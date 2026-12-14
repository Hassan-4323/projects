const userModel = require("../models/user.model");
const jwt = require("jsonwebtoken");
const emailService = require("../services/email.service");
const tokenBlackListModel = require("../models/blackList.model");

async function userRegisterController(req, res) {
  const { email, password, username } = req.body;

  if (!email || !password || !username) {
    return res.status(400).json({
      message: "Email, password and username are required",
    });
  }

  const isExist = await userModel.findOne({
    email: email.toLowerCase().trim(),
  });

  if (isExist) {
    return res.status(422).json({
      message: "User already exist with this email",
      status: "failed",
    });
  }

  const user = await userModel.create({
    email,
    password,
    username,
  });

  const token = jwt.sign(
    { userId: user._id },
    process.env.JWT_SECRET,
    {
      expiresIn: "3d",
    }
  );

  res.cookie("token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: 3 * 24 * 60 * 60 * 1000,
  });

  res.status(201).json({
    user: {
      _id: user._id,
      email: user.email,
      username: user.username,
    },
    token,
  });

  await emailService.sendRegistrationEmail(
    user.email,
    user.username
  );
}

async function userLoginController(req, res) {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({
      message: "Email and password are required",
    });
  }

  const user = await userModel
    .findOne({ email: email.toLowerCase().trim() })
    .select("+password");

  if (!user) {
    return res.status(401).json({
      message: "Email and Password is Invalid",
    });
  }

  const isValidPassword = await user.comparePassword(password);

  if (!isValidPassword) {
    return res.status(401).json({
      message: "Email and Password is Invalid",
    });
  }

  const token = jwt.sign(
    { userId: user._id },
    process.env.JWT_SECRET,
    {
      expiresIn: "3d",
    }
  );

  res.cookie("token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: 3 * 24 * 60 * 60 * 1000,
  });

  res.status(200).json({
    user: {
      _id: user._id,
      email: user.email,
      username: user.username,
    },
    token,
  });
}

async function userLogoutController(req, res) {
  const token =
    req.cookies?.token ||
    req.headers.authorization?.split(" ")[1];

  if (token) {
    await tokenBlackListModel.create({ token });
  }

  res.clearCookie("token", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
  });

  return res.status(200).json({
    message: "User logout successfully",
  });
}

module.exports = {
  userRegisterController,
  userLoginController,
  userLogoutController,
};