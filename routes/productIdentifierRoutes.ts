const express = require('express');
const router = express.Router();
const ProductIdentifierController = require('../controllers/productIdentifierController');
const { protect, restrictTo } = require('../middleware/authMiddleware');
const { requireCompanyWriter } = require('../utils/companyScope');
// Registering, pairing, printing or removing a product's identifiers: its own
// company only (2026-12-21).
const writer = (pick: (req: any) => any) => [protect, requireCompanyWriter({ productOf: pick })];
const identifierProduct = async (req: any) => {
    const ProductIdentifier = require('../models/productIdentifierModel');
    const doc = /^[a-f0-9]{24}$/i.test(String(req.params.id)) ? await ProductIdentifier.findById(req.params.id).select('product_id').lean() : null;
    return doc?.product_id || null;
};

router.post('/', ...writer((req: any) => req.body?.product_id), ProductIdentifierController.register);
router.post('/bulk', ...writer((req: any) => req.body?.product_id), ProductIdentifierController.bulkRegister);
router.post('/pair', ...writer((req: any) => req.body?.product_id), ProductIdentifierController.pair);
router.get('/', ProductIdentifierController.listForProduct);
router.post('/:productId/print', ...writer((req: any) => req.params.productId), ProductIdentifierController.printIdentifiers);
router.delete('/:id', ...writer(identifierProduct), ProductIdentifierController.remove);

module.exports = router;
