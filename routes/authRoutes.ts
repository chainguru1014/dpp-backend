const express = require('express');
import type { Request, Response } from 'express';
const rateLimit = require('express-rate-limit');
const router = express.Router();
const AuthController = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

// 5 requests / 15 min / IP. The per-email 60s resend cooldown (enforced in the
// controller) covers the gap this misses when many users share one IP (NAT).
const otpRequestLimiter = rateLimit({
    max: 5,
    windowMs: 15 * 60 * 1000,
    message: 'Too many code requests from this IP, please try again later'
});

// More generous — legitimate users retyping a code they mistyped.
const otpVerifyLimiter = rateLimit({
    max: 20,
    windowMs: 15 * 60 * 1000,
    message: 'Too many attempts from this IP, please try again later'
});

router.post('/google', AuthController.google);
router.post('/apple', AuthController.apple);
// Return URL for Apple's web sign-in on Android; the app reads the result itself.
router.all('/apple/callback', (_req: Request, res: Response) => res.type('html').send('<!doctype html><title>Sign in with Apple</title><p>Returning to the app…</p>'));
router.post('/otp/request', otpRequestLimiter, AuthController.otpRequest);
router.post('/signup/otp/request', otpRequestLimiter, AuthController.signupOtpRequest);
router.post('/otp/verify', otpVerifyLimiter, AuthController.otpVerify);
// The test code for the app to fill in, only while TEST_OTP_PREFILL=on.
router.get('/test-code', AuthController.testCode);
// Staff: sign in with a password, register after an email code, and the
// company list for that form.
router.post('/staff/login', otpVerifyLimiter, AuthController.staffLogin);
router.post('/staff/register', otpRequestLimiter, AuthController.staffRegister);
router.get('/staff/companies', AuthController.staffCompanies);
// Until publishing: Consumer / Professional sign straight in to a test account
// (only when PREVIEW_AUTO_LOGIN=on in .env).
router.post('/preview-login', otpVerifyLimiter, AuthController.previewLogin);
router.get('/preview-staff-password', AuthController.previewStaffPassword);
router.get('/preview-accounts', AuthController.previewAccounts);
router.post('/preview-password-login', otpVerifyLimiter, AuthController.previewPasswordLogin);
// Face sign-in (self-hosted CompreFace). Signup creates an account, so it
// shares the OTP request limiter's tight budget.
router.post('/face/signup', otpRequestLimiter, AuthController.faceSignup);
router.post('/face/login', otpVerifyLimiter, AuthController.faceLogin);
// Signed in: register (or replace) your face for Face login.
router.post('/face/enroll', protect, AuthController.faceEnroll);
router.post('/avatar', protect, AuthController.setAvatar);
// Their own profile on the admin site: name, pictures, password.
const ProfileController = require('../controllers/profileController');
router.get('/my-profile', protect, ProfileController.getMyProfile);
router.put('/my-profile', protect, ProfileController.updateMyProfile);
router.post('/my-photo', protect, ProfileController.setMyPhoto);
router.get('/my-vcard', protect, ProfileController.downloadMyVcard);
router.post('/my-vcard', protect, ProfileController.uploadMyVcard);
router.delete('/my-vcard', protect, ProfileController.removeMyVcard);
router.get('/my-vcard/link', protect, ProfileController.myVcardLink);
router.get('/vcard/:kind/:id', otpVerifyLimiter, ProfileController.sharedVcard);
router.post('/my-password', otpVerifyLimiter, protect, ProfileController.changeMyPassword);
// This device: known? (Start shows Login if so, else the register flow.)
router.get('/device/:deviceId', AuthController.deviceStatus);
router.post('/device', protect, AuthController.registerDevice);
router.post('/profile/complete', protect, AuthController.completeProfile);
router.post('/device-token', protect, AuthController.registerDeviceToken);
router.post('/ai-concierge-consent', protect, AuthController.aiConciergeConsent);
// The signed-in shopper or staff member deletes their own account (App Store 5.1.1(v)).
router.delete('/account', protect, AuthController.deleteAccount);

module.exports = router;
