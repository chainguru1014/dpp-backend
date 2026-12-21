const express = require('express');
const router = express.Router();
const QRcodeController = require('../controllers/qrcodeController');
const { protect, restrictTo } = require('../middleware/authMiddleware');
const { requireCompanyWriter } = require('../utils/companyScope');
// Making, printing or voiding a product's codes: its own company only.
const codesOf = (pick: (req: any) => any) => [protect, requireCompanyWriter({ productOf: pick })];
// Business (admin site / staff) only: a company or an employee signed in.
const business = [protect, restrictTo('Company', 'Employee')];
// A shopper's own scans only: the user_id is the signed-in user's (2026-12-15).
const ownScans = [protect, restrictTo('User'), (req: any, _res: any, next: any) => { req.query = { ...(req.query || {}), user_id: String(req.user.id) }; next(); }];

// Protect all routes after this middleware
// router.use(authController.protect);

router.get('/', ...business, QRcodeController.getAllQRcodes);
router.post('/product', QRcodeController.getQRcodesWithProductId);
router.post('/decrypt', QRcodeController.decrypt);
router.post('/resolve-url', QRcodeController.resolveProductByQrUrl);
router.post('/scan/record', QRcodeController.recordScan);
router.get('/scan/list', ...ownScans, QRcodeController.getScannedProducts);
router.get('/scan/history/mine', ...ownScans, QRcodeController.getMyProductScanHistory);
router.get('/scan/history', ...business, QRcodeController.getScanHistory); // Admin scan-history feed
router.get('/analytics', ...business, QRcodeController.getAnalytics); // Dashboard analytics
router.post('/serialdata/productinfo',QRcodeController.getProductInfoWithSerial);
router.post('/serials',QRcodeController.getSerials)
router.delete('/product/:productId/:qrcodeId', ...codesOf((req: any) => req.params.productId), QRcodeController.deleteQrcode); // Void one minted QR code
router.get('/product/:key', QRcodeController.getProductByKey); // Public web endpoint
router.get('/public/:productId/:qrcodeId', QRcodeController.getPublicProductByIds); // Public app/web endpoint
router.get('/gs1/:gtin/:serial', QRcodeController.getPublicProductByGs1); // Public: GS1 Digital Link /01/:gtin/21/:serial
router.get('/:id', QRcodeController.getQRcode);
router.post('/', ...codesOf((req: any) => req.body?.product_id), QRcodeController.addQRcode);
router.put('/:id', ...codesOf((req: any) => req.body?.product_id), QRcodeController.updateQRcode);
router.delete('/:id', ...codesOf(() => null), QRcodeController.deleteQRcode);
router.get('/:id/productinfo', QRcodeController.getProductInfoWithQRCodeID);

// Security QR Code routes
router.post('/security/generate', ...codesOf((req: any) => req.body?.product_id), QRcodeController.generateSecurityQRCodes);
router.post('/security/product', QRcodeController.getSecurityQRCodes);
router.post('/security/:productId/print', ...codesOf((req: any) => req.params.productId), QRcodeController.printSecurityQRCodes);
router.delete('/security/:productId/:securityQrcodeId', ...codesOf((req: any) => req.params.productId), QRcodeController.deleteSecurityQrcode);



module.exports = router;