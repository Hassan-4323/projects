const transactionModel = require("../models/transaction.model");
const ledgerModel = require("../models/ledger.model");
const accountModel = require("../models/account.model");
const emailService = require("../services/email.service");
const mongoose = require("mongoose");

async function createTransaction(req, res) {
  const {
    fromAccount,
    toAccount,
    amount,
    idemPotencyKey,
  } = req.body;

  if (!fromAccount || !toAccount || !amount || !idemPotencyKey) {
    return res.status(400).json({
      message:
        "fromAccount, toAccount, amount and idemPotencyKey are required",
    });
  }

  if (
    !mongoose.isValidObjectId(fromAccount) ||
    !mongoose.isValidObjectId(toAccount)
  ) {
    return res.status(400).json({
      message: "Invalid account ID",
    });
  }

  const numericAmount = Number(amount);

  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({
      message: "Transaction amount must be greater than zero",
    });
  }

  if (fromAccount === toAccount) {
    return res.status(400).json({
      message: "Sender and receiver accounts cannot be the same",
    });
  }

  const isTransactionAlreadyExists =
    await transactionModel.findOne({
      idempotencykey: idemPotencyKey,
    });

  if (isTransactionAlreadyExists) {
    if (isTransactionAlreadyExists.status === "COMPLETED") {
      return res.status(200).json({
        message: "Transaction already Processed",
        transaction: isTransactionAlreadyExists,
      });
    }

    if (isTransactionAlreadyExists.status === "PENDING") {
      return res.status(200).json({
        message: "Transaction is still in Process",
        transaction: isTransactionAlreadyExists,
      });
    }

    return res.status(400).json({
      message: "Transaction cannot be processed again",
    });
  }

  const fromUserAccount = await accountModel.findOne({
    _id: fromAccount,
    user: req.user._id,
  });

  const toUserAccount = await accountModel.findOne({
    _id: toAccount,
  });

  if (!fromUserAccount || !toUserAccount) {
    return res.status(400).json({
      message: "Invalid fromAccount or toAccount",
    });
  }

  if (
    fromUserAccount.status !== "ACTIVE" ||
    toUserAccount.status !== "ACTIVE"
  ) {
    return res.status(400).json({
      message:
        "Both fromAccount and toAccount must be ACTIVE to process a transaction",
    });
  }

  const balance = await fromUserAccount.getBalance();

  if (balance < numericAmount) {
    return res.status(400).json({
      message: `Insufficient balance. Current balance is ${balance}. Requested balance is ${numericAmount}`,
    });
  }

  let transaction;
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const existingTransaction = await transactionModel.findOne({
        idempotencykey: idemPotencyKey,
      }).session(session);

      if (existingTransaction) {
        const error = new Error("Transaction already exists");
        error.code = "DUPLICATE_TRANSACTION";
        throw error;
      }

      [transaction] = await transactionModel.create(
        [
          {
            fromAccount: fromUserAccount._id,
            toAccount: toUserAccount._id,
            amount: numericAmount,
            idempotencykey: idemPotencyKey,
            status: "PENDING",
          },
        ],
        { session }
      );

      await ledgerModel.create(
        [
          {
            account: fromUserAccount._id,
            amount: numericAmount,
            transaction: transaction._id,
            type: "DEBIT",
          },
        ],
        { session }
      );

      await ledgerModel.create(
        [
          {
            account: toUserAccount._id,
            amount: numericAmount,
            transaction: transaction._id,
            type: "CREDIT",
          },
        ],
        { session }
      );

      transaction.status = "COMPLETED";
      await transaction.save({ session });
    });

  } catch (error) {
    if (
      error.code === 11000 ||
      error.code === "DUPLICATE_TRANSACTION"
    ) {
      const existingTransaction = await transactionModel.findOne({
        idempotencykey: idemPotencyKey,
      });

      if (existingTransaction) {
        return res.status(200).json({
          message: "Transaction already Processed",
          transaction: existingTransaction,
        });
      }
    }

    return res.status(500).json({
      message: "Transaction processing failed",
    });
  } finally {
    await session.endSession();
  }

  await emailService.sendTransactionEmail(
    req.user.email,
    req.user.username,
    numericAmount,
    toUserAccount._id
  );

  return res.status(201).json({
    message: "Transaction completed successfully",
    transaction,
  });
}

async function createInitialFundsTransaction(req, res) {
  const {
    toAccount,
    amount,
    idemPotencyKey,
  } = req.body;

  if (!toAccount || !amount || !idemPotencyKey) {
    return res.status(400).json({
      message:
        "toAccount, amount and idemPotencyKey are required",
    });
  }

  if (!mongoose.isValidObjectId(toAccount)) {
    return res.status(400).json({
      message: "Invalid toAccount",
    });
  }

  const numericAmount = Number(amount);

  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({
      message: "Transaction amount must be greater than zero",
    });
  }

  const existingTransaction = await transactionModel.findOne({
    idempotencykey: idemPotencyKey,
  });

  if (existingTransaction) {
    return res.status(200).json({
      message: "Transaction already Processed",
      transaction: existingTransaction,
    });
  }

  const toUserAccount = await accountModel.findById(toAccount);

  if (!toUserAccount) {
    return res.status(400).json({
      message: "Invalid toAccount",
    });
  }

  if (toUserAccount.status !== "ACTIVE") {
    return res.status(400).json({
      message: "Destination account must be ACTIVE",
    });
  }

  const fromUserAccount = await accountModel.findOne({
    user: req.user._id,
  });

  if (!fromUserAccount) {
    return res.status(400).json({
      message: "System user account not found",
    });
  }

  if (fromUserAccount.status !== "ACTIVE") {
    return res.status(400).json({
      message: "System user account must be ACTIVE",
    });
  }

  let transaction;
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const existing = await transactionModel.findOne({
        idempotencykey: idemPotencyKey,
      }).session(session);

      if (existing) {
        const error = new Error("Transaction already exists");
        error.code = "DUPLICATE_TRANSACTION";
        throw error;
      }

      [transaction] = await transactionModel.create(
        [
          {
            fromAccount: fromUserAccount._id,
            toAccount: toUserAccount._id,
            amount: numericAmount,
            idempotencykey: idemPotencyKey,
            status: "PENDING",
          },
        ],
        { session }
      );

      await ledgerModel.create(
        [
          {
            account: fromUserAccount._id,
            amount: numericAmount,
            transaction: transaction._id,
            type: "DEBIT",
          },
        ],
        { session }
      );

      await ledgerModel.create(
        [
          {
            account: toUserAccount._id,
            amount: numericAmount,
            transaction: transaction._id,
            type: "CREDIT",
          },
        ],
        { session }
      );

      transaction.status = "COMPLETED";
      await transaction.save({ session });
    });

  } catch (error) {
    if (error.code === 11000 || error.code === "DUPLICATE_TRANSACTION") {
      const existing = await transactionModel.findOne({
        idempotencykey: idemPotencyKey,
      });

      if (existing) {
        return res.status(200).json({
          message: "Transaction already Processed",
          transaction: existing,
        });
      }
    }

    return res.status(500).json({
      message: "Initial funds transaction processing failed",
    });
  } finally {
    await session.endSession();
  }

  return res.status(201).json({
    message: "Initial funds transaction completed successfully",
    transaction,
  });
}

module.exports = {
  createTransaction,
  createInitialFundsTransaction,
};