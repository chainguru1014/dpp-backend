const express = require('express');
const router = express.Router();
const UserController = require('../controllers/userController');
const { protect } = require('../middleware/authMiddleware');
const { requireSuperAdmin } = require('../middleware/superAdmin');

// Mobile app authentication routes
router.post('/login', UserController.login);
router.post('/check-username', UserController.checkUsername);
router.post('/register', UserController.register);
router.post('/google-login', UserController.googleLogin);
router.post('/complete-google-profile', UserController.completeGoogleProfile);
// Signed in, and only your own profile (2026-12-15: was open to anyone).
router.put('/profile/:id', protect, (req: any, res: any, next: any) => (req.user?.actorKind === 'User' && String(req.user.id) === String(req.params.id) ? next() : res.status(403).json({ status: 'fail', message: 'You can only change your own profile.' })), UserController.updateProfile);

// Their own body size and style, used by the AI pages.
router.get('/my-style', protect, UserController.getMyStyle);
router.put('/my-style', protect, UserController.saveMyStyle);

// The admin lists (every company and app user), approving and removing
// accounts: the Yometel admin only.
router.get('/admin-data', protect, requireSuperAdmin, UserController.getAdminUserData);
router.patch('/:id/approve', protect, requireSuperAdmin, UserController.approveUser);
router.get('/:id/export', protect, requireSuperAdmin, UserController.exportUser);
router.delete('/:id', protect, requireSuperAdmin, UserController.deleteUser);
router.put('/:id', protect, requireSuperAdmin, UserController.updateUser);

module.exports = router;

