// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/interfaces/IERC7984ERC20Wrapper.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

import {ConfidentialTokenDeployer} from "../ConfidentialToken.sol";
import {AuctionConfig, HushAuction} from "../HushAuction.sol";
import {
    CreateTaxTokenParams,
    CreatorBuyParams,
    Distribution,
    DistributionTarget,
    FeeConfig,
    FeeSlotType,
    GraduationFloorParams,
    GraduationFloorResultV2,
    IFlapLauncherDescription,
    IFlapPortal,
    IFlapStrategy
} from "./IFlap.sol";

/// @title FlapHushPool
/// @notice A sealed auction that is also a Flap Launcher. It creates its token and pool through the Pool Launch Portal.
contract FlapHushPool is HushAuction, IFlapStrategy, IFlapLauncherDescription {
    using SafeERC20 for IERC20;

    bytes32 private constant CREATOR_EXTENSION = keccak256("flap.extension.creator.v1");

    IFlapPortal public portal;

    error OnlyPortal();
    error BelowCreationFloor(uint256 floorUsd);

    function initialize(
        IFlapPortal portal_,
        IERC7984ERC20Wrapper payment_,
        ConfidentialTokenDeployer deployer_,
        address creator_,
        AuctionConfig calldata c
    ) external initializer {
        _initializeAuction(payment_, deployer_, creator_, c);
        portal = portal_;
        _checkCreationFloor();
    }

    /// @notice Launches the token on Flap and opens the pool with everything that was raised. Anyone can call it.
    /// @param salt A salt that gives the token address the ending Flap requires.
    /// @param unwrapProof The proof for the pending unwrap. Ignored when the unwrap was already finalized.
    function launch(bytes32 salt, bytes calldata unwrapProof) external nonReentrant {
        (IERC20 quote, uint256 poolQuote) = _startLaunch(unwrapProof);
        quote.forceApprove(address(portal), poolQuote);
        CreatorBuyParams memory noBuy;
        (address token_, address pool_) = portal.launchTaxTokenV2(
            _launchParams(salt, address(quote), poolQuote),
            Distribution({
                target: DistributionTarget.EXPLICIT,
                strategy: address(this),
                amount: uint128(totalSupply / 2),
                configData: ""
            }),
            noBuy
        );
        if (token_ != token) revert UnexpectedDistribution();
        _finishLaunch(pool_, poolQuote);
    }

    /// @dev Called by the Portal in the middle of {launch} to hand over the half that was sold.
    function initializeDistribution(address token_, uint256 amount, bytes calldata, bytes32) external {
        if (msg.sender != address(portal)) revert OnlyPortal();
        if (phase != Phase.Trading || token != address(0) || amount != totalSupply / 2) revert UnexpectedDistribution();
        token = token_;
        IERC20(token_).safeTransferFrom(msg.sender, address(this), amount);
        emit FlapDistributionInitialized(token_, amount);
    }

    /// @notice The Launcher description Flap and trading terminals read.
    function description() external view returns (string memory) {
        return string.concat(
            '{"v":1,"name":"',
            Strings.escapeJSON(name),
            '","symbol":"',
            Strings.escapeJSON(symbol),
            '","quoteToken":"',
            Strings.toHexString(payment.underlying()),
            '","targetRaise":"',
            Strings.toString(uint256(floorRaise) * SHARE_RATE),
            unicode'","poolTokenRatio":"500000000000000000","titleZh":"密封竞价发射","titleEn":"Sealed-bid launch",',
            unicode'"summaryZh":"出价全程加密，合约在密文上算出唯一成交价。所有募集资金与一半代币注入流动性池，开盘价等于成交价。",',
            '"summaryEn":"Bids stay encrypted. The contract finds one price without opening any of them. ',
            'Every dollar raised goes into the pool with half of the supply, so trading opens at the price winners paid."}'
        );
    }

    function _launchParams(bytes32 salt, address quote, uint256 poolQuote)
        private
        view
        returns (CreateTaxTokenParams memory p)
    {
        p.name = name;
        p.symbol = symbol;
        p.meta = meta;
        p.totalSupply = totalSupply;
        p.salt = salt;
        p.quoteToken = quote;
        p.poolQuote = poolQuote;
        p.poolToken = totalSupply / 2;
        p.buyTaxRate = taxBps;
        p.sellTaxRate = taxBps;
        p.taxDuration = 30 days;
        p.antiFarmerDuration = 1 days;
        p.feeConfigs = new FeeConfig[](1);
        p.feeConfigs[0] = FeeConfig({feeType: FeeSlotType.MARKETING, bps: 10_000, configData: abi.encode(creator)});
        p.extensionID = CREATOR_EXTENSION;
        p.extensionData = abi.encode(creator);
    }

    /// @dev Flap refuses pools below a minimum size. Checking it now means the lowest price level can always launch.
    function _checkCreationFloor() private view {
        address quote = payment.underlying();
        (bool enabled, uint256 priceUsd) = portal.launchQuoteConfig(0, quote);
        if (!enabled) revert InvalidConfig();
        GraduationFloorParams memory p;
        p.quoteToken = quote;
        p.quotePriceUsd = priceUsd;
        p.poolQuote = floorRaise * payment.rate();
        p.poolToken = totalSupply / 2;
        p.totalSupply = totalSupply;
        GraduationFloorResultV2 memory floor = portal.graduationFloorV2(p);
        if (!floor.meetsCreateFloor) revert BelowCreationFloor(floor.createFloorUsdWad);
    }
}
