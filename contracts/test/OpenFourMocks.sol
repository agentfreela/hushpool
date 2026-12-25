// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ISealedSale} from "../openfour/SealedModules.sol";

contract MockSealedSale is ISealedSale {
    uint256 public saleQuote;

    event Cloned(address instance);

    function setSaleQuote(uint256 value) external {
        saleQuote = value;
    }

    function clone(address implementation) external {
        emit Cloned(Clones.clone(implementation));
    }
}
