// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {
    CurveContext,
    CurveLiquiditySnapshot,
    CurveResult,
    FeeTier,
    IOpenFourCurveModule,
    IOpenFourModule,
    IOpenFourModuleSchema,
    IOpenFourPresetValidator,
    IOpenFourTradeModule,
    ModuleEncodeSchema,
    ParamDescriptor,
    TokenCreateParams,
    TokenInitParams,
    TradeContext,
    TradeResult
} from "./IOpenFour.sol";

/// @notice What the two modules need to know about a sealed auction.
interface ISealedSale {
    /// @notice Quote the auction pays for the whole sale. Zero while the price is sealed.
    function saleQuote() external view returns (uint256);
}

/// @dev What the curve and the trade module share. Each instance serves one token and one auction.
abstract contract SealedModule is Initializable, IOpenFourModule, IOpenFourModuleSchema {
    address public boundToken;
    address public fourCore;
    ISealedSale public auction;
    bytes private initParams;
    string private moduleVersion;

    error ZeroAddress();
    error WrongToken(address token);

    constructor() {
        _disableInitializers();
    }

    function _bind(address token, address fourCore_, bytes calldata params, string calldata version_)
        internal
        onlyInitializing
    {
        address auction_ = abi.decode(params, (address));
        if (token == address(0) || fourCore_ == address(0) || auction_ == address(0)) revert ZeroAddress();
        boundToken = token;
        fourCore = fourCore_;
        auction = ISealedSale(auction_);
        initParams = params;
        moduleVersion = version_;
    }

    function getInitParams() external view returns (bytes memory) {
        return initParams;
    }

    function _descriptor(string memory tag) internal view returns (bytes8, string memory, string memory) {
        return (bytes8(keccak256(bytes(tag))), tag, moduleVersion);
    }

    function _schema(string memory kind) internal pure returns (ModuleEncodeSchema memory schema) {
        schema.kind = kind;
        schema.version = 1;
        schema.params = new ParamDescriptor[](1);
        schema.params[0].name = "auction";
        schema.params[0].abiType = "address";
        schema.params[0].title = "Sealed auction";
        schema.params[0].hint = "The contract that finds the price and buys the whole sale.";
    }

    modifier onlyBound(address token) {
        if (token != boundToken) revert WrongToken(token);
        _;
    }
}

/// @title SealedPriceCurve
/// @notice An OpenFour curve with no price until a sealed auction has found one.
/// @dev The curve never sees a bid. It reads one number, after the auction made it public.
contract SealedPriceCurve is SealedModule, IOpenFourCurveModule {
    uint256 public saleAmount;

    error NothingForSale();

    function init(
        address token,
        address fourCore_,
        TokenCreateParams calldata tokenParams,
        bytes calldata params,
        string calldata version_
    ) external initializer {
        if (tokenParams.saleAmount == 0) revert NothingForSale();
        _bind(token, fourCore_, params, version_);
        saleAmount = tokenParams.saleAmount;
    }

    function descriptor() external view returns (bytes8, string memory, string memory) {
        return _descriptor("module.curve.sealed_price");
    }

    function moduleEncodeSchema() external pure returns (ModuleEncodeSchema memory) {
        return _schema("curve");
    }

    function evaluate(CurveContext calldata ctx) external view onlyBound(ctx.token) returns (CurveResult memory r) {
        uint256 quote = auction.saleQuote();
        if (!ctx.isBuy) r.reason = "Selling starts when the pool opens";
        else if (quote == 0) r.reason = "The price is still sealed";
        else if (ctx.amount != saleAmount || ctx.remainingForSale != saleAmount) r.reason = "The sale is one single trade";
        else (r.executable, r.quoteAmount) = (true, quote);
    }

    function evaluateReverse(
        address token,
        bool isBuy,
        uint256 quoteBudget,
        uint256 remainingForSale,
        uint256,
        uint256
    ) external view onlyBound(token) returns (uint256 tokenAmount, uint256 curveQuote) {
        uint256 quote = auction.saleQuote();
        if (isBuy && quote != 0 && quoteBudget >= quote && remainingForSale == saleAmount) return (saleAmount, quote);
    }

    function getInitialPrice() external view returns (uint256) {
        return _price();
    }

    function getLastPrice(address token, uint256, uint256) external view onlyBound(token) returns (uint256) {
        return _price();
    }

    function getLiquiditySnapshot(address token, uint256 remainingForSale, uint256 totalRaised)
        external
        view
        onlyBound(token)
        returns (CurveLiquiditySnapshot memory snapshot)
    {
        snapshot.available = true;
        snapshot.remainingForSale = remainingForSale;
        snapshot.totalRaised = totalRaised;
        snapshot.lastPrice = _price();
    }

    function _price() private view returns (uint256) {
        return Math.mulDiv(auction.saleQuote(), 1 ether, saleAmount);
    }
}

/// @title AuctionOnlyTrade
/// @notice An OpenFour trade policy with one allowed trade, the one in which the auction buys for all its winners.
contract AuctionOnlyTrade is SealedModule, IOpenFourTradeModule {
    /// @dev Returned as data, never thrown from here. OpenFour shows it to whoever tried to trade.
    error OnlyTheAuctionTrades(address trader);

    function init(address token, address fourCore_, bytes calldata params, string calldata version_)
        external
        initializer
    {
        _bind(token, fourCore_, params, version_);
    }

    function descriptor() external view returns (bytes8, string memory, string memory) {
        return _descriptor("module.trade.auction_only");
    }

    function moduleEncodeSchema() external pure returns (ModuleEncodeSchema memory) {
        return _schema("trade");
    }

    function evaluate(TradeContext calldata ctx) external view onlyBound(ctx.token) returns (TradeResult memory r) {
        r.fees = new FeeTier[](0);
        if (ctx.isBuy && ctx.trader == address(auction)) (r.allowed, r.maxAmount) = (true, type(uint256).max);
        else r.revertData = abi.encodeWithSelector(OnlyTheAuctionTrades.selector, ctx.trader);
    }
}

/// @title SealedPresetValidator
/// @notice Checks what no single module can see when a token with the sealed preset is created.
contract SealedPresetValidator is IOpenFourPresetValidator {
    error DifferentAuctions();
    error HalfMustBeSold();

    function validate(uint256, TokenInitParams calldata p) external pure {
        if (keccak256(p.curveParams) != keccak256(p.tradeParams)) revert DifferentAuctions();
        if (p.saleAmount == 0 || p.saleAmount * 2 != p.maxSupply) revert HalfMustBeSold();
    }
}
