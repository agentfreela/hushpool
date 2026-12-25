// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/interfaces/IERC7984ERC20Wrapper.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ConfidentialTokenDeployer} from "../ConfidentialToken.sol";
import {AuctionConfig, HushAuction} from "../HushAuction.sol";
import {CreateTokenArgs, FeeTier, IOpenFourCore, IPairFactory} from "./IOpenFour.sol";
import {ISealedSale} from "./SealedModules.sol";

/// @notice What OpenFour's signer approves before a token can be created.
struct CreateRequest {
    uint256 requestId;
    uint256 validTimestamp;
    bytes32 tokenSalt;
    bytes signature;
}

/// @title OpenFourHushPool
/// @notice A sealed auction whose token is born on OpenFour, the launch engine of Four.meme.
/// @dev The token exists from the first minute, with its whole supply in the OpenFour vault, a curve that answers
/// "the price is still sealed" and a trade policy that only knows this contract. After the reveal the auction buys the
/// whole sale in one trade, which sells the vault out and makes OpenFour open the PancakeSwap pool by itself.
/// OpenFour signs before bidding starts, so nobody outside the auction can stop a launch once bids are in.
contract OpenFourHushPool is HushAuction, ISealedSale {
    using SafeERC20 for IERC20;

    IOpenFourCore public core;
    IPairFactory public pairs;
    uint256 public presetId;
    uint256 public saleQuote;

    error PoolDidNotOpen();

    function initialize(
        IOpenFourCore core_,
        IPairFactory pairs_,
        uint256 presetId_,
        IERC7984ERC20Wrapper payment_,
        ConfidentialTokenDeployer deployer_,
        address creator_,
        AuctionConfig calldata c,
        bytes calldata createArgs,
        bytes calldata signature
    ) external payable initializer {
        _initializeAuction(payment_, deployer_, creator_, c);
        core = core_;
        pairs = pairs_;
        presetId = presetId_;
        token = core_.createToken{value: msg.value}(createArgs, signature);
    }

    /// @notice Buys the whole sale with everything that was raised, which opens the pool. Anyone can call it.
    /// @dev OpenFour charges its fee on top of the price, so the price leaves room for it. When the pool opens it also
    /// rewards whoever created the token, which is this contract, so the reward is passed on.
    function launch(bytes calldata unwrapProof) external nonReentrant {
        (IERC20 quote, uint256 poolQuote) = _startLaunch(unwrapProof);
        (uint256 fee,,) =
            core.feeRouter().previewDistribution(presetId, poolQuote, new FeeTier[](0), false, block.number);
        saleQuote = Math.mulDiv(poolQuote, poolQuote, poolQuote + fee);
        quote.forceApprove(address(core), poolQuote);
        core.buy(token, totalSupply / 2, poolQuote, 0, "");
        address pair = pairs.getPair(token, address(quote));
        if (pair == address(0)) revert PoolDidNotOpen();
        quote.safeTransfer(creator, quote.balanceOf(address(this)));
        _finishLaunch(pair, saleQuote);
    }
}

/// @title OpenFourHushPoolFactory
/// @notice Creates sealed auctions together with their OpenFour token, in one transaction.
contract OpenFourHushPoolFactory {
    IOpenFourCore public immutable core;
    IPairFactory public immutable pairs;
    uint256 public immutable presetId;
    IERC7984ERC20Wrapper public immutable payment;
    ConfidentialTokenDeployer public immutable deployer;
    address public immutable implementation;

    event AuctionCreated(address indexed auction, address indexed creator, address token);

    error NoTaxOnStandardTokens();

    constructor(
        IOpenFourCore core_,
        IPairFactory pairs_,
        uint256 presetId_,
        IERC7984ERC20Wrapper payment_,
        ConfidentialTokenDeployer deployer_
    ) {
        core = core_;
        pairs = pairs_;
        presetId = presetId_;
        payment = payment_;
        deployer = deployer_;
        implementation = address(new OpenFourHushPool());
    }

    function create(AuctionConfig calldata c, CreateRequest calldata r) external payable returns (address auction) {
        if (c.taxBps != 0) revert NoTaxOnStandardTokens();
        auction = Clones.cloneDeterministic(implementation, _salt(msg.sender, r.requestId));
        OpenFourHushPool pool = OpenFourHushPool(auction);
        bytes memory args = createArgs(auction, c, r, msg.value);
        pool.initialize{value: msg.value}(core, pairs, presetId, payment, deployer, msg.sender, c, args, r.signature);
        emit AuctionCreated(auction, msg.sender, pool.token());
    }

    /// @notice Where the auction of a request will live. OpenFour signs for this address.
    function predict(address creator, uint256 requestId) external view returns (address) {
        return Clones.predictDeterministicAddress(implementation, _salt(creator, requestId));
    }

    /// @notice The exact bytes OpenFour signs.
    function createArgs(address auction, AuctionConfig calldata c, CreateRequest calldata r, uint256 fee)
        public
        view
        returns (bytes memory)
    {
        CreateTokenArgs memory a;
        a.requestId = r.requestId;
        a.presetId = presetId;
        a.validTimestamp = r.validTimestamp;
        a.createFee = fee;
        a.initParams.name = c.name;
        a.initParams.symbol = c.symbol;
        a.initParams.tokenUri = c.meta;
        a.initParams.maxSupply = c.totalSupply;
        a.initParams.saleAmount = c.totalSupply / 2;
        a.initParams.raiseAmount = c.floorRaise * payment.rate();
        a.initParams.quoteAsset = payment.underlying();
        a.initParams.tokenSalt = r.tokenSalt;
        a.initParams.curveParams = abi.encode(auction);
        a.initParams.tradeParams = abi.encode(auction);
        return abi.encode(a);
    }

    function _salt(address creator, uint256 requestId) private pure returns (bytes32) {
        return keccak256(abi.encode(creator, requestId));
    }
}
