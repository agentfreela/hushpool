// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/interfaces/IERC7984ERC20Wrapper.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";

interface IMintable is IERC20 {
    function mint(address to, uint256 amount) external;
}

/// @title TestDollarFaucet
/// @notice Testnet only. Mints the free test dollar and shields it in the same transaction.
/// @dev Everybody gets the same round amount, so the public part of a deposit says nothing about the bid that follows.
contract TestDollarFaucet {
    IERC7984ERC20Wrapper public immutable payment;
    uint256 public constant AMOUNT = 10_000 ether;

    constructor(IERC7984ERC20Wrapper payment_) {
        payment = payment_;
    }

    function drip() external {
        IMintable dollar = IMintable(payment.underlying());
        dollar.mint(address(this), AMOUNT);
        dollar.approve(address(payment), AMOUNT);
        payment.wrap(msg.sender, AMOUNT);
    }
}
