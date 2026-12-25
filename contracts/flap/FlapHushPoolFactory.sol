// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/interfaces/IERC7984ERC20Wrapper.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ConfidentialTokenDeployer} from "../ConfidentialToken.sol";
import {AuctionConfig} from "../HushAuction.sol";
import {FlapHushPool} from "./FlapHushPool.sol";
import {FieldDescriptor, IFlapLauncherFactory, IFlapPortal, LauncherDataSchema} from "./IFlap.sol";

/// @title FlapHushPoolFactory
/// @notice Creates sealed auctions through Flap's Pool Launch Portal (`Portal.newLauncher`).
contract FlapHushPoolFactory is IFlapLauncherFactory {
    IFlapPortal public immutable portal;
    IERC7984ERC20Wrapper public immutable payment;
    ConfidentialTokenDeployer public immutable deployer;
    address public immutable guardian;
    address public implementation;
    address[] private auctions;

    event AuctionCreated(address indexed auction, address indexed creator);
    event ImplementationChanged(address implementation);

    error OnlyPortal();
    error OnlyGuardian();
    error NoCreationFee();

    constructor(
        IFlapPortal portal_,
        IERC7984ERC20Wrapper payment_,
        ConfidentialTokenDeployer deployer_,
        address guardian_
    ) {
        portal = portal_;
        payment = payment_;
        deployer = deployer_;
        guardian = guardian_;
        implementation = address(new FlapHushPool());
    }

    function newLauncher(address creator, bytes calldata data) external payable returns (address launcher) {
        if (msg.sender != address(portal)) revert OnlyPortal();
        if (msg.value != 0) revert NoCreationFee();
        AuctionConfig memory config = abi.decode(data, (AuctionConfig));
        launcher = Clones.clone(implementation);
        auctions.push(launcher);
        FlapHushPool(launcher).initialize(portal, payment, deployer, creator, config);
        emit AuctionCreated(launcher, creator);
    }

    /// @notice Changes the code that future auctions use.
    /// @dev Auctions that already exist never change. Code that can read sealed bids must stay what bidders saw.
    function upgradeVaultImplementation(address newImplementation) external {
        if (msg.sender != guardian) revert OnlyGuardian();
        implementation = newImplementation;
        emit ImplementationChanged(newImplementation);
    }

    function factorySpecVersion() external pure returns (string memory) {
        return "lf-v1";
    }

    function launcherDataSchema() external pure returns (LauncherDataSchema memory schema) {
        schema.description =
            "Sealed-bid launch. Half of the supply is auctioned at one price and every dollar raised opens the pool.";
        schema.fields = new FieldDescriptor[](8);
        schema.fields[0] = FieldDescriptor("name", "string", "Token name", 0);
        schema.fields[1] = FieldDescriptor("symbol", "string", "Token symbol", 0);
        schema.fields[2] = FieldDescriptor("meta", "string", "IPFS CID of the token metadata", 0);
        schema.fields[3] = FieldDescriptor("totalSupply", "uint256", "Total supply, half of it is auctioned", 18);
        schema.fields[4] = FieldDescriptor("floorRaise", "uint256", "Lowest raise that launches the token, in USD", 6);
        schema.fields[5] = FieldDescriptor("raiseStep", "uint256", "Distance between two price levels, in USD", 6);
        schema.fields[6] = FieldDescriptor("biddingSeconds", "uint256", "How long bidding stays open, in seconds", 0);
        schema.fields[7] = FieldDescriptor("taxBps", "uint16", "Buy and sell tax paid to you, 100 is 1%", 0);
    }

    function auctionCount() external view returns (uint256) {
        return auctions.length;
    }

    /// @notice The latest auctions, newest first.
    function latestAuctions(uint256 limit) external view returns (address[] memory page) {
        uint256 total = auctions.length;
        page = new address[](limit < total ? limit : total);
        for (uint256 i = 0; i < page.length; ++i) {
            page[i] = auctions[total - 1 - i];
        }
    }
}
