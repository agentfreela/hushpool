// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {
    CreateTaxTokenParams,
    CreatorBuyParams,
    Distribution,
    GraduationFloorParams,
    GraduationFloorResultV2,
    IFlapLauncherFactory,
    IFlapStrategy
} from "../flap/IFlap.sol";

contract MockDollar is ERC20("USD", "USD") {
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract MockLaunchedToken is ERC20 {
    constructor(string memory name_, string memory symbol_, uint256 supply) ERC20(name_, symbol_) {
        _mint(msg.sender, supply);
    }
}

contract MockPortal {
    address public immutable dollar;
    bool public paused;
    address public lastToken;
    uint256 public lastPoolQuote;
    uint256 public lastPoolToken;

    event FlapNewLauncherCreated(address launcher, address launcherFactory, address creator, string description);

    error LaunchLiquidityTooLow();
    error Paused();

    constructor(address dollar_) {
        dollar = dollar_;
    }

    function setPaused(bool value) external {
        paused = value;
    }

    function newLauncher(address factory, bytes calldata data) external payable returns (address launcher) {
        launcher = IFlapLauncherFactory(factory).newLauncher{value: msg.value}(msg.sender, data);
        (, bytes memory text) = launcher.staticcall(abi.encodeWithSignature("description()"));
        emit FlapNewLauncherCreated(launcher, factory, msg.sender, abi.decode(text, (string)));
    }

    function launchQuoteConfig(uint8, address quoteToken) external view returns (bool, uint256) {
        return (quoteToken == dollar, 1 ether);
    }

    function graduationFloorV2(GraduationFloorParams calldata p)
        public
        pure
        returns (GraduationFloorResultV2 memory r)
    {
        r.quoteUsdWad = (p.poolQuote * p.quotePriceUsd) / 1 ether;
        r.createFloorUsdWad = (750 ether * p.totalSupply) / p.poolToken;
        r.floorUsdWad = 2 * r.createFloorUsdWad;
        r.multiplierBps = 10_000;
        r.meetsCreateFloor = r.quoteUsdWad >= r.createFloorUsdWad;
        r.meetsFloor = r.quoteUsdWad >= r.floorUsdWad;
    }

    function launchTaxTokenV2(
        CreateTaxTokenParams calldata p,
        Distribution calldata distribution,
        CreatorBuyParams calldata
    ) external payable returns (address token, address pool) {
        if (paused) revert Paused();
        GraduationFloorParams memory f;
        f.quotePriceUsd = 1 ether;
        f.poolQuote = p.poolQuote;
        f.poolToken = p.poolToken;
        f.totalSupply = p.totalSupply;
        if (!this.graduationFloorV2(f).meetsCreateFloor) revert LaunchLiquidityTooLow();

        MockLaunchedToken created = new MockLaunchedToken(p.name, p.symbol, p.totalSupply);
        token = address(created);
        pool = address(uint160(uint256(keccak256(abi.encode(token)))));
        ERC20(p.quoteToken).transferFrom(msg.sender, pool, p.poolQuote);
        created.transfer(pool, p.poolToken);
        created.approve(distribution.strategy, distribution.amount);
        IFlapStrategy(distribution.strategy).initializeDistribution(
            token, distribution.amount, distribution.configData, p.salt
        );
        (lastToken, lastPoolQuote, lastPoolToken) = (token, p.poolQuote, p.poolToken);
    }
}
