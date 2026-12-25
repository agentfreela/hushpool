// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, ebool, euint64, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/interfaces/IERC7984ERC20Wrapper.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {ConfidentialTokenDeployer} from "./ConfidentialToken.sol";

/// @dev The wrapper overload that takes an amount the contract already holds. It is missing from the base interface.
interface IPaymentToken is IERC7984ERC20Wrapper {
    function unwrap(address from, address to, euint64 amount) external returns (bytes32 unwrapRequestId);
}

struct AuctionConfig {
    string name;
    string symbol;
    string meta;
    uint256 totalSupply;
    uint256 floorRaise;
    uint256 raiseStep;
    uint256 biddingSeconds;
    uint16 taxBps;
}

/// @title HushAuction
/// @notice A sealed-bid, single-price token sale that opens its own trading pool.
///
/// Half of the supply is sold in the auction. Every dollar raised goes into the pool together with the other half,
/// so trading opens at the price every winner paid.
///
/// A bid is one confidential transfer. The encrypted amount is the budget, and its last four bits name the highest
/// of 16 price levels the bidder accepts. The contract adds the budget to an encrypted demand curve and never
/// learns, stores or emits anything about it in the clear.
///
/// When bidding ends the contract computes, on ciphertexts,
///
///     raise = max over levels of min(demand(level), raiseAt(level))
///
/// which is the point where demand meets supply. That single number is the only value an auction ever decrypts.
///
/// Where the token is born and the pool opens is the job of a venue contract that inherits this one.
///
/// @dev Instances are minimal clones. They cannot be upgraded or paused and have no owner, because whoever could
/// change this code could also open the bids it is allowed to read.
abstract contract HushAuction is IERC7984Receiver, Initializable, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    enum Phase {
        Bidding,
        Revealing,
        Funding,
        Trading,
        Refunding
    }

    struct Bid {
        address bidder;
        bool claimed;
        euint8 level;
        euint64 budget;
        euint64 tokensOut;
        euint64 refundOut;
    }

    struct Overview {
        Phase phase;
        address creator;
        uint64 biddingEnds;
        uint64 floorRaise;
        uint64 raiseStep;
        uint16 taxBps;
        uint256 totalSupply;
        uint256 bidCount;
        bytes32 sealedRaise;
        uint64 raise;
        bytes32 unwrapId;
        address token;
        address pool;
        address shares;
        string name;
        string symbol;
        string meta;
    }

    uint8 public constant LEVELS = 16;
    uint256 public constant MAX_BIDS = 1 << 20;
    uint64 public constant MAX_BUDGET = 1_000_000e6 + LEVELS - 1;
    uint64 public constant MAX_RAISE = 1_000_000_000e6;
    uint256 public constant RESCUE_DELAY = 7 days;
    uint256 private constant MIN_BIDDING = 1 minutes;
    uint256 private constant MAX_BIDDING = 30 days;
    uint256 internal constant SHARE_RATE = 1e12;
    uint8 private constant RATIO_BITS = 16;
    uint16 private constant MAX_TAX_BPS = 1000;

    IERC7984ERC20Wrapper public payment;
    ConfidentialTokenDeployer public deployer;
    address public creator;

    Phase public phase;
    uint8 private clearingLevel;
    bool private rationed;
    uint16 public taxBps;
    uint64 public biddingEnds;
    uint64 public floorRaise;
    uint64 public raiseStep;
    uint64 public raise;
    uint256 public totalSupply;

    string public name;
    string public symbol;
    string public meta;

    address public token;
    address public pool;
    IERC7984ERC20Wrapper public shares;

    Bid[] private bids;
    euint64[LEVELS] private demand;
    euint64 private sealedRaise;
    euint64 private fillRatio;
    bytes32 private unwrapId;

    event BidSealed(uint256 indexed id, address indexed bidder);
    event BiddingClosed(bytes32 sealedRaise);
    event PriceRevealed(uint64 raise);
    event RefundsOpened();
    event Launched(address indexed token, address indexed pool, address shares, uint256 poolQuote);
    event Claimed(uint256 indexed id, address indexed bidder);
    event BidShared(uint256 indexed id, address indexed viewer);

    error InvalidConfig();
    error OnlyPaymentToken();
    error OnlyBidder();
    error WrongPhase();
    error BiddingIsOver();
    error TooEarly();
    error TooManyBids();
    error AlreadyClaimed();
    error UnexpectedDistribution();

    constructor() {
        _disableInitializers();
    }

    function _initializeAuction(
        IERC7984ERC20Wrapper payment_,
        ConfidentialTokenDeployer deployer_,
        address creator_,
        AuctionConfig calldata c
    ) internal onlyInitializing {
        FHE.setCoprocessor(ZamaConfig.getBscCoprocessorConfig());

        uint256 topRaise = c.floorRaise + c.raiseStep * (LEVELS - 1);
        if (
            bytes(c.name).length == 0 || bytes(c.name).length > 32 || bytes(c.symbol).length == 0
                || bytes(c.symbol).length > 12 || c.floorRaise == 0 || c.raiseStep == 0 || topRaise > MAX_RAISE
                || c.totalSupply == 0 || c.totalSupply % (2 * SHARE_RATE) != 0
                || c.totalSupply / (2 * SHARE_RATE) > type(uint56).max || c.biddingSeconds < MIN_BIDDING
                || c.biddingSeconds > MAX_BIDDING || c.taxBps > MAX_TAX_BPS
        ) revert InvalidConfig();

        payment = payment_;
        deployer = deployer_;
        creator = creator_;
        name = c.name;
        symbol = c.symbol;
        meta = c.meta;
        totalSupply = c.totalSupply;
        floorRaise = uint64(c.floorRaise);
        raiseStep = uint64(c.raiseStep);
        taxBps = c.taxBps;
        biddingEnds = uint64(block.timestamp + c.biddingSeconds);
    }

    // ------------------------------------------------------------------ bidding

    /// @notice Receives a bid. Bidders call `confidentialTransferAndCall` on the payment token.
    /// @dev A budget above {MAX_BUDGET} is returned in full by the payment token and counts as zero.
    function onConfidentialTransferReceived(address, address from, euint64 amount, bytes calldata)
        external
        returns (ebool accepted)
    {
        if (msg.sender != address(payment)) revert OnlyPaymentToken();
        if (phase != Phase.Bidding || block.timestamp >= biddingEnds) revert BiddingIsOver();
        if (bids.length == MAX_BIDS) revert TooManyBids();

        euint64 zero = FHE.asEuint64(0);
        accepted = FHE.le(amount, MAX_BUDGET);
        euint64 budget = FHE.select(accepted, amount, zero);
        euint8 level = FHE.and(FHE.asEuint8(budget), LEVELS - 1);

        _addDemand(0, budget);
        for (uint8 i = 1; i < LEVELS; ++i) {
            _addDemand(i, FHE.select(FHE.ge(level, i), budget, zero));
        }

        Bid storage bid = bids.push();
        bid.bidder = from;
        bid.level = FHE.allowThis(level);
        bid.budget = FHE.allow(FHE.allowThis(budget), from);

        FHE.allowTransient(accepted, msg.sender);
        emit BidSealed(bids.length - 1, from);
    }

    /// @notice Ends bidding and computes the raise on ciphertexts. Anyone can call it once time is up.
    function close() external nonReentrant {
        if (phase != Phase.Bidding) revert WrongPhase();
        if (block.timestamp < biddingEnds) revert TooEarly();

        if (bids.length == 0) {
            _openRefunds();
            return;
        }

        euint64[] memory best = new euint64[](LEVELS);
        for (uint8 i = 0; i < LEVELS; ++i) {
            best[i] = FHE.min(demand[i], raiseAt(i));
        }
        for (uint256 n = LEVELS / 2; n > 0; n /= 2) {
            for (uint256 i = 0; i < n; ++i) {
                best[i] = FHE.max(best[2 * i], best[2 * i + 1]);
            }
        }

        euint64 result = FHE.select(FHE.ge(demand[0], floorRaise), best[0], FHE.asEuint64(0));
        sealedRaise = FHE.makePubliclyDecryptable(FHE.allowThis(result));
        phase = Phase.Revealing;
        emit BiddingClosed(euint64.unwrap(result));
    }

    // ------------------------------------------------------------------ settlement

    /// @notice Records the decrypted raise. The proof is signed by the key management network, so anyone can bring it.
    /// @dev Zero means that demand did not reach the lowest level. Everybody is refunded and nothing else is learned.
    function reveal(uint64 raise_, bytes calldata proof) external nonReentrant {
        if (phase != Phase.Revealing) revert WrongPhase();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint64.unwrap(sealedRaise);
        FHE.checkSignatures(handles, abi.encode(raise_), proof);
        emit PriceRevealed(raise_);

        if (raise_ == 0) {
            _openRefunds();
            return;
        }

        raise = raise_;
        phase = Phase.Funding;

        uint64 above = raise_ - floorRaise;
        clearingLevel = uint8(above / raiseStep);
        rationed = above % raiseStep == 0;
        if (rationed) fillRatio = FHE.allowThis(_fillRatio(clearingLevel, raise_));

        euint64 amount = FHE.asEuint64(raise_);
        FHE.allowTransient(amount, address(payment));
        unwrapId = IPaymentToken(address(payment)).unwrap(address(this), address(this), amount);
    }

    /// @notice Pays out one bid. Anyone can call it, the bidder is always the one who is paid.
    /// @dev Winners and losers go through the same steps, so watching a claim does not tell them apart.
    function claim(uint256 id) external nonReentrant {
        if (phase != Phase.Trading && phase != Phase.Refunding) revert WrongPhase();
        Bid storage bid = bids[id];
        if (bid.claimed) revert AlreadyClaimed();
        bid.claimed = true;
        address bidder = bid.bidder;

        if (phase == Phase.Refunding) {
            bid.refundOut = bid.budget;
            _send(payment, bidder, bid.budget);
        } else {
            (euint64 paid, euint64 credited) = _fill(bid);
            euint64 tokensOut = FHE.mulDiv(credited, uint64(totalSupply / (2 * SHARE_RATE)), raise);
            euint64 refundOut = FHE.sub(bid.budget, paid);
            bid.tokensOut = FHE.allow(FHE.allowThis(tokensOut), bidder);
            bid.refundOut = FHE.allow(FHE.allowThis(refundOut), bidder);
            _send(shares, bidder, tokensOut);
            _send(payment, bidder, refundOut);
        }
        emit Claimed(id, bidder);
    }

    /// @notice Opens full refunds when an auction has not launched {RESCUE_DELAY} after bidding ended.
    /// @param unwrapProof Needed only if the raise was revealed and its unwrap is still pending.
    function rescue(bytes calldata unwrapProof) external nonReentrant {
        if (phase == Phase.Trading || phase == Phase.Refunding) revert WrongPhase();
        if (block.timestamp < biddingEnds + RESCUE_DELAY) revert TooEarly();
        if (phase == Phase.Funding) {
            (IERC20 quote, uint256 poolQuote) = _collectRaise(unwrapProof);
            quote.forceApprove(address(payment), poolQuote);
            payment.wrap(address(this), poolQuote);
        }
        _openRefunds();
    }

    /// @notice Lets a bidder show one bid to one other address, for example an accountant. It cannot be taken back.
    function shareBid(uint256 id, address viewer) external {
        Bid storage bid = bids[id];
        if (msg.sender != bid.bidder) revert OnlyBidder();
        FHE.allow(bid.budget, viewer);
        if (bid.claimed) {
            FHE.allow(bid.refundOut, viewer);
            if (phase == Phase.Trading) FHE.allow(bid.tokensOut, viewer);
        }
        emit BidShared(id, viewer);
    }

    // ------------------------------------------------------------------ views

    /// @notice Dollars raised if the auction clears exactly at `level`, in payment token units.
    function raiseAt(uint8 level) public view returns (uint64) {
        return floorRaise + raiseStep * level;
    }

    function bidCount() external view returns (uint256) {
        return bids.length;
    }

    /// @notice One bid. The three amounts are ciphertext handles that only the bidder can decrypt.
    function bidAt(uint256 id)
        external
        view
        returns (address bidder, bool claimed, bytes32 budget, bytes32 tokensOut, bytes32 refundOut)
    {
        Bid storage bid = bids[id];
        return (
            bid.bidder,
            bid.claimed,
            euint64.unwrap(bid.budget),
            euint64.unwrap(bid.tokensOut),
            euint64.unwrap(bid.refundOut)
        );
    }

    function overview() external view returns (Overview memory o) {
        o.phase = phase;
        o.creator = creator;
        o.biddingEnds = biddingEnds;
        o.floorRaise = floorRaise;
        o.raiseStep = raiseStep;
        o.taxBps = taxBps;
        o.totalSupply = totalSupply;
        o.bidCount = bids.length;
        o.sealedRaise = euint64.unwrap(sealedRaise);
        o.raise = raise;
        o.unwrapId = unwrapId;
        o.token = token;
        o.pool = pool;
        o.shares = address(shares);
        o.name = name;
        o.symbol = symbol;
        o.meta = meta;
    }

    // ------------------------------------------------------------------ internals

    /// @dev Turns the raise into plain dollars this contract holds, ready for the venue to open the pool.
    function _startLaunch(bytes calldata unwrapProof) internal returns (IERC20 quote, uint256 poolQuote) {
        if (phase != Phase.Funding) revert WrongPhase();
        (quote, poolQuote) = _collectRaise(unwrapProof);
        phase = Phase.Trading;
    }

    /// @dev Shields the half that was sold, so what each winner receives stays sealed too.
    function _finishLaunch(address pool_, uint256 poolQuote) internal {
        IERC20 coin = IERC20(token);
        uint256 sold = totalSupply / 2;
        pool = pool_;
        IERC7984ERC20Wrapper shares_ =
            deployer.deploy(coin, string.concat("Confidential ", name), string.concat("c", symbol));
        shares = shares_;
        coin.forceApprove(address(shares_), sold);
        shares_.wrap(address(this), sold);
        if (coin.balanceOf(address(shares_)) < sold) revert UnexpectedDistribution();
        emit Launched(address(coin), pool_, address(shares_), poolQuote);
    }

    function _addDemand(uint8 level, euint64 amount) private {
        euint64 current = demand[level];
        demand[level] = FHE.allowThis(FHE.isInitialized(current) ? FHE.add(current, amount) : amount);
    }

    /// @dev Share of the clearing level that fits, as a 16-bit fraction. Long division on ciphertexts, because both
    /// numbers would tell the public how much demand there was.
    function _fillRatio(uint8 level, uint64 raise_) private returns (euint64 ratio) {
        euint64 above = level + 1 < LEVELS ? demand[level + 1] : FHE.asEuint64(0);
        euint64 wanted = FHE.sub(demand[level], above);
        euint64 rest = FHE.sub(raise_, above);
        euint64 zero = FHE.asEuint64(0);
        ratio = zero;
        for (uint8 i = RATIO_BITS; i > 0; --i) {
            rest = FHE.shl(rest, 1);
            ebool fits = FHE.ge(rest, wanted);
            rest = FHE.select(fits, FHE.sub(rest, wanted), rest);
            ratio = FHE.or(ratio, FHE.select(fits, FHE.asEuint64(uint64(1) << (i - 1)), zero));
        }
    }

    /// @dev `paid` rounds up and `credited` rounds down, so payouts can never exceed what the auction holds.
    function _fill(Bid storage bid) private returns (euint64 paid, euint64 credited) {
        euint64 zero = FHE.asEuint64(0);
        ebool above = FHE.gt(bid.level, clearingLevel);
        paid = zero;
        credited = zero;
        if (rationed) {
            ebool atPrice = FHE.eq(bid.level, clearingLevel);
            euint64 scaled = FHE.mul(bid.budget, fillRatio);
            euint64 roundedUp = FHE.add(FHE.shr(FHE.add(scaled, bid.budget), RATIO_BITS), uint64(1));
            credited = FHE.select(atPrice, FHE.shr(scaled, RATIO_BITS), zero);
            paid = FHE.select(atPrice, FHE.min(bid.budget, roundedUp), zero);
        }
        credited = FHE.select(above, bid.budget, credited);
        paid = FHE.select(above, bid.budget, paid);
    }

    function _send(IERC7984ERC20Wrapper asset, address to, euint64 amount) private {
        FHE.allowTransient(amount, address(asset));
        asset.confidentialTransfer(to, amount);
    }

    function _openRefunds() private {
        phase = Phase.Refunding;
        emit RefundsOpened();
    }

    function _collectRaise(bytes calldata unwrapProof) private returns (IERC20 quote, uint256 poolQuote) {
        quote = IERC20(payment.underlying());
        poolQuote = raise * payment.rate();
        if (quote.balanceOf(address(this)) < poolQuote) payment.finalizeUnwrap(unwrapId, raise, unwrapProof);
    }
}
