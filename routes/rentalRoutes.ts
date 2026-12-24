const express = require('express');
const router = express.Router();
const RentalController = require('../controllers/rentalController');
const { protect, restrictTo } = require('../middleware/authMiddleware');
const { blockSuperWrites } = require('../utils/companyScope');

// Rentals (see controllers/rentalController). Consumers rent and follow their
// own rentals; houses and their staff manage pieces, rentals, cleaning and
// stock counts of their company.
// The super admin sees every house's work but changes none of it (2026-12-21).
router.use(protect, blockSuperWrites);

// Consumers
router.get('/offer/:productId', restrictTo('User'), RentalController.offer);
router.get('/my', restrictTo('User'), RentalController.listMine);
router.post('/my', restrictTo('User'), RentalController.createMine);
router.get('/my/:key', restrictTo('User'), RentalController.getMine);
router.put('/my/:key', restrictTo('User'), RentalController.mineAction);

// Houses and staff
const staff = restrictTo('Company', 'Employee');
router.get('/summary', staff, RentalController.summary);
router.get('/stats', staff, RentalController.stats);
router.get('/places', staff, RentalController.places);
router.get('/consumers', staff, RentalController.consumers);
router.get('/settings', staff, RentalController.getSettings);
router.put('/settings', staff, RentalController.saveSettings);

router.get('/units', staff, RentalController.listUnits);
router.post('/units', staff, RentalController.addUnits);
router.post('/units/resolve', staff, RentalController.resolveUnits);
router.post('/whose', staff, RentalController.whose);
router.get('/tags', staff, RentalController.tags);
router.get('/units/:key', staff, RentalController.getUnit);
router.put('/units/:key', staff, RentalController.updateUnit);

router.get('/rentals', staff, RentalController.listRentals);
router.post('/rentals', staff, RentalController.createRental);
router.get('/rentals/:key', staff, RentalController.getRental);
router.put('/rentals/:key', staff, RentalController.rentalAction);

router.get('/batches', staff, RentalController.listBatches);
router.post('/batches', staff, RentalController.createBatch);
router.get('/batches/:key', staff, RentalController.getBatch);
router.put('/batches/:key', staff, RentalController.batchAction);

router.get('/counts', staff, RentalController.listCounts);
router.get('/counts/expected', staff, RentalController.countExpected);
router.post('/counts', staff, RentalController.createCount);

module.exports = router;
