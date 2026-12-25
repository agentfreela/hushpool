// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {
    ERC7984ERC20Wrapper
} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";

/// @title ConfidentialToken
/// @notice An ERC-7984 token backed one to one by an ERC-20. Balances and transfers are encrypted.
/// @dev No owner, no upgrade path and no observer. Nobody can be given access to somebody else's balance.
contract ConfidentialToken is ERC7984ERC20Wrapper, ZamaBscConfig {
    constructor(IERC20 underlying_, string memory name_, string memory symbol_)
        ERC7984(name_, symbol_, "")
        ERC7984ERC20Wrapper(underlying_)
    {}
}

/// @notice Holds the creation code of {ConfidentialToken}, so an auction can deploy one without carrying it.
contract ConfidentialTokenDeployer {
    event ConfidentialTokenDeployed(address indexed underlying, address wrapper);

    function deploy(IERC20 underlying, string calldata name, string calldata symbol)
        external
        returns (ConfidentialToken wrapper)
    {
        wrapper = new ConfidentialToken(underlying, name, symbol);
        emit ConfidentialTokenDeployed(address(underlying), address(wrapper));
    }
}
