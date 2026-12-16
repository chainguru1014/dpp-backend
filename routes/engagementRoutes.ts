const express = require('express');
const router = express.Router();
const EngagementController = require('../controllers/engagementController');
const { protect } = require('../middleware/authMiddleware');
const { warmRecommendations } = require('../controllers/aiController');

// After a change to what the shopper likes, keeps or buys: their kept
// recommendations are worked out again in the background (client
// 2026-11-30: the Recommend page should open fast).
const rewarm = (req: any, res: any, next: any) => {
    res.on('finish', () => {
        if (res.statusCode >= 400) return;
        const uid = req.body?.user_id || req.query?.user_id || req.user?._id;
        if (uid) warmRecommendations(String(uid)).catch(() => {});
    });
    next();
};

router.get('/follow/status', EngagementController.getFollowStatus);
router.post('/follow', EngagementController.followBrand);
router.delete('/follow', EngagementController.unfollowBrand);
router.get('/follow/list', EngagementController.listFollowedBrands);
router.get('/brand/stats', EngagementController.getBrandStats);
router.get('/brand/followers', EngagementController.listBrandFollowers);

router.get('/album/status', EngagementController.getAlbumStatus);
router.post('/album', rewarm, EngagementController.addAlbumItem);
router.delete('/album', rewarm, EngagementController.removeAlbumItem);
router.get('/album/list', EngagementController.listAlbumItems);
router.get('/album/counts', EngagementController.albumCounts); // How many shoppers saved each product

router.get('/cart/status', protect, EngagementController.getCartStatus);
router.get('/cart', protect, EngagementController.listCartItems);
router.post('/cart', protect, rewarm, EngagementController.addCartItem);
router.delete('/cart', protect, rewarm, EngagementController.removeCartItem);

router.post('/purchase', rewarm, EngagementController.addPurchaseHistory);
router.get('/purchase/list', EngagementController.listPurchaseHistory);

router.post('/product-reaction', rewarm, EngagementController.setProductReaction);
router.get('/product-reaction', EngagementController.getProductReaction);
router.get('/product-reactions', EngagementController.listProductReactions);

// Signed in only (client 2026-12-16): the email names its sender.
router.post('/email/send', protect, EngagementController.sendBrandOrProductEmail);

module.exports = router;
