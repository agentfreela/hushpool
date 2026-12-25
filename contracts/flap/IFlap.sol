// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @notice The parts of Flap's Pool Launch protocol that Hushpool talks to.
/// @dev Written from the public documentation at https://docs.flap.sh, no Flap source code is included.

enum FeeSlotType {
    NONE,
    DEFLATION,
    LP_BPS,
    MARKETING,
    VAULT,
    DIVIDEND
}

struct FeeConfig {
    FeeSlotType feeType;
    uint16 bps;
    bytes configData;
}

struct CreateTaxTokenParams {
    string name;
    string symbol;
    string meta;
    uint256 totalSupply;
    bytes32 salt;
    address quoteToken;
    uint8 dexId;
    uint256 poolQuote;
    uint256 poolToken;
    uint16 buyTaxRate;
    uint16 sellTaxRate;
    uint32 taxDuration;
    uint32 antiFarmerDuration;
    FeeConfig[] feeConfigs;
    uint8 antiSniperMode;
    uint32 exemptWindow;
    address[] exemptAddrs;
    uint256 creatorBuyQuote;
    bytes32 extensionID;
    bytes extensionData;
    address commissionReceiver;
}

struct CreatorBuyParams {
    uint256 minOutputAmount;
    bytes permitData;
}

enum DistributionTarget {
    NONE,
    EXPLICIT,
    VAULT
}

struct Distribution {
    DistributionTarget target;
    address strategy;
    uint128 amount;
    bytes configData;
}

struct GraduationFloorParams {
    address quoteToken;
    uint256 quotePriceUsd;
    uint256 poolQuote;
    uint256 poolToken;
    uint256 totalSupply;
    address vaultFactory;
}

struct GraduationFloorResultV2 {
    bool meetsFloor;
    uint256 floorUsdWad;
    uint256 quoteUsdWad;
    uint16 multiplierBps;
    bool meetsCreateFloor;
    uint256 createFloorUsdWad;
}

interface IFlapPortal {
    function newLauncher(address launcherFactory, bytes calldata data) external payable returns (address launcher);

    function launchTaxTokenV2(
        CreateTaxTokenParams calldata params,
        Distribution calldata distribution,
        CreatorBuyParams calldata creatorBuy
    ) external payable returns (address token, address pool);

    function launchQuoteConfig(uint8 kind, address quoteToken)
        external
        view
        returns (bool enabled, uint256 quotePriceUsd);

    function graduationFloorV2(GraduationFloorParams calldata params)
        external
        view
        returns (GraduationFloorResultV2 memory);
}

interface IFlapStrategy {
    event FlapDistributionInitialized(address token, uint256 amount);

    function initializeDistribution(address token, uint256 amount, bytes calldata configData, bytes32 salt) external;
}

interface IFlapLauncherDescription {
    function description() external view returns (string memory);
}

struct FieldDescriptor {
    string name;
    string fieldType;
    string description;
    uint8 decimals;
}

struct LauncherDataSchema {
    string description;
    FieldDescriptor[] fields;
    bool isArray;
}

interface IFlapLauncherFactory {
    function newLauncher(address creator, bytes calldata data) external payable returns (address launcher);

    function factorySpecVersion() external pure returns (string memory);

    function launcherDataSchema() external pure returns (LauncherDataSchema memory);

    function upgradeVaultImplementation(address newImplementation) external;
}
