const express = require('express');
const router = express.Router();
const SL = require('../controllers/secondLifeController');
const { protect, restrictTo } = require('../middleware/authMiddleware');
const { blockSuperWrites } = require('../utils/companyScope');

// Second life: repair, resell and recycle (see controllers/secondLifeController).
// The super admin sees every house's work but changes none of it (2026-12-21).
router.use(protect, blockSuperWrites);

// Consumers
const user = restrictTo('User');
router.get('/my', user, SL.my);
router.get('/my/pieces/:key', user, SL.myPiece);
router.post('/my/requests', user, SL.createMine);
router.get('/my/requests/:key', user, SL.myRequest);
router.put('/my/requests/:key', user, SL.myAction);
router.get('/preowned', SL.preownedList);
router.get('/preowned/:key', SL.preownedOne);

// Houses and staff
const staff = restrictTo('Company', 'Employee');
router.get('/summary', staff, SL.summary);
router.get('/requests', staff, SL.listRequests);
router.get('/requests/:key', staff, SL.getRequest);
router.put('/requests/:key', staff, SL.requestAction);
router.post('/resolve', staff, SL.resolve);
router.get('/pieces', staff, SL.listPieces);
router.get('/pieces/:key', staff, SL.getPiece);
router.put('/pieces/:key', staff, SL.pieceAction);
router.get('/bags', staff, SL.listBags);
router.get('/bags/:key', staff, SL.getBag);
router.put('/bags/:key', staff, SL.bagAction);
router.get('/settings', staff, SL.getSettings);
router.put('/settings', staff, SL.saveSettings);

module.exports = router;
