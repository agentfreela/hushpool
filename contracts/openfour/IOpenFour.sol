// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The parts of OpenFour that Hushpool talks to.
/// @dev Written after the public MIT interfaces at https://github.com/four-meme-community/openfour-docs. Names, order
/// and types follow them, so selectors and encodings are the same.

struct TokenInitParams {
    string name;
    string symbol;
    string tokenUri;
    uint256 maxSupply;
    uint256 saleAmount;
    uint256 raiseAmount;
    address quoteAsset;
    bytes32 tokenSalt;
    bytes tokenParams;
    bytes vaultParams;
    bytes curveParams;
    bytes tradeParams;
    bytes migrateParams;
    bytes customDataParams;
}

struct TokenCreateParams {
    uint256 requestId;
    string name;
    string symbol;
    uint256 maxSupply;
    uint256 saleAmount;
    uint256 raiseAmount;
    address quoteAsset;
    string tokenUri;
    bytes tokenParams;
    bytes32 tokenSalt;
}

struct CreateTokenArgs {
    uint256 requestId;
    uint256 presetId;
    uint256 validTimestamp;
    uint256 createFee;
    uint256 presaleQuote;
    bool antiSniperEnabled;
    address partner;
    TokenInitParams initParams;
}

struct CurveContext {
    address token;
    address trader;
    uint256 amount;
    bool isBuy;
    uint256 remainingForSale;
    uint256 totalRaised;
    uint256 timestamp;
    bytes proof;
}

struct CurveResult {
    bool executable;
    uint256 quoteAmount;
    uint256 adjustedAmount;
    string reason;
}

struct CurveLiquiditySnapshot {
    bool available;
    uint256 initialQuoteLiquidity;
    uint256 initialTokenLiquidity;
    uint256 currentQuoteLiquidity;
    uint256 currentTokenLiquidity;
    uint256 remainingForSale;
    uint256 totalRaised;
    uint256 lastPrice;
}

struct FeeTier {
    address recipient;
    uint16 bps;
}

struct TradeContext {
    address token;
    address trader;
    uint256 amount;
    bool isBuy;
    uint256 timestamp;
    uint256 blockNumber;
    uint256 remainingForSale;
    uint256 totalRaised;
    uint256 curveQuote;
    bytes proof;
}

struct TradeResult {
    bool allowed;
    uint256 minAmount;
    uint256 maxAmount;
    FeeTier[] fees;
    bytes revertData;
}

struct ParamDescriptor {
    string name;
    string abiType;
    uint8 decimals;
    bool optional;
    string title;
    string defaultValue;
    string hint;
    string minValue;
    string maxValue;
}

struct ModuleEncodeSchema {
    string kind;
    uint8 version;
    ParamDescriptor[] params;
}

interface IOpenFourCore {
    function createToken(bytes memory createArgs, bytes memory signature) external payable returns (address token);

    function buy(address token, uint256 amount, uint256 maxPayAmount, uint256 options, bytes calldata proof)
        external
        payable;

    function feeRouter() external view returns (IOpenFourFeeRouter);
}

interface IOpenFourFeeRouter {
    function previewDistribution(
        uint256 presetId,
        uint256 curveQuote,
        FeeTier[] calldata tradeFees,
        bool antiSniperEnabled,
        uint256 createBlock
    ) external view returns (uint256 totalFee, uint256 netQuote, uint256 antiSniperFee);
}

/// @dev What curve and trade modules have in common.
interface IOpenFourModule {
    function descriptor() external view returns (bytes8 tagId, string memory tag, string memory version);

    function getInitParams() external view returns (bytes memory);
}

interface IOpenFourModuleSchema {
    function moduleEncodeSchema() external pure returns (ModuleEncodeSchema memory);
}

interface IOpenFourCurveModule is IOpenFourModule {
    function init(
        address token,
        address fourCore,
        TokenCreateParams calldata tokenParams,
        bytes calldata params,
        string calldata moduleVersion
    ) external;

    function evaluate(CurveContext calldata ctx) external view returns (CurveResult memory);

    function evaluateReverse(
        address token,
        bool isBuy,
        uint256 quoteBudget,
        uint256 remainingForSale,
        uint256 totalRaised,
        uint256 timestamp
    ) external view returns (uint256 tokenAmount, uint256 curveQuote);

    function getInitialPrice() external view returns (uint256);

    function getLastPrice(address token, uint256 remainingForSale, uint256 totalRaised)
        external
        view
        returns (uint256);

    function getLiquiditySnapshot(address token, uint256 remainingForSale, uint256 totalRaised)
        external
        view
        returns (CurveLiquiditySnapshot memory snapshot);
}

interface IOpenFourTradeModule is IOpenFourModule {
    function init(address token, address fourCore, bytes calldata params, string calldata moduleVersion) external;

    function evaluate(TradeContext calldata ctx) external view returns (TradeResult memory result);
}

interface IOpenFourPresetValidator {
    function validate(uint256 presetId, TokenInitParams calldata params) external view;
}

interface IPairFactory {
    function getPair(address tokenA, address tokenB) external view returns (address pair);
}
