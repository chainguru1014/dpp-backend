const express = require('express');
const router = express.Router();
const ProductController = require('../controllers/productController');
const { protect, restrictTo } = require('../middleware/authMiddleware');
const { requireCompanyWriter } = require('../utils/companyScope');
// Changing a product: only its own company (account or Supervisor); the
// super admin views (2026-12-21). These routes had no sign-in check before.
const ownProduct = [protect, requireCompanyWriter({ productOf: (req: any) => req.params.id })];
const companyOnly = [protect, requireCompanyWriter()];

// Protect all routes after this middleware
// router.use(authController.protect);

router.get('/', ProductController.getAllProducts);
router.get('/by-user', ProductController.getProductsByUser);
router.get('/by-brand', ProductController.getProductsByBrand);
router.get('/catalog', ProductController.getCatalog); // Public: products shoppers can buy (recommendations)
router.post('/filter', ProductController.getAllProducts);
router.post('/transfer', ProductController.transfer);
router.post('/bulk-import', ...companyOnly, ProductController.bulkImport);
router.get('/:id', ProductController.getProduct);
router.post('/', ...companyOnly, ProductController.addProduct);
router.post('/:id/mint', ...ownProduct, ProductController.mint);
router.put('/:id', ...ownProduct, ProductController.updateProduct);
router.post('/:id/print', ...ownProduct, ProductController.printQRCodes);
router.post('/:id/removal-summary', ...ownProduct, ProductController.removalSummary);
router.delete('/:id', ...ownProduct, ProductController.deleteProduct);
router.get('/transactions/:id/:token_id',ProductController.getTransaction);


module.exports = router;