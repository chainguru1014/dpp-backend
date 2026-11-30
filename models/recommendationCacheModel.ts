const mongoose = require("mongoose");

// The AI's last picks for one recommendations request (client 2026-11-30:
// the Recommend page waited on the AI every time). key: who asked and what
// (user, current product, count, brand scope); sig: everything the picks
// depend on (preferences, the shopper's history, the catalogue); prefsSig:
// the preferences alone. body: the request, so the picks can be worked out
// again in the background when the shopper likes / dislikes / saves.
const recommendationCacheSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    userId: { type: String, default: '', index: true },
    sig: { type: String, default: '' },
    prefsSig: { type: String, default: '' },
    ids: { type: [String], default: [] },
    reasons: { type: mongoose.Schema.Types.Mixed, default: {} },
    body: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: true });

module.exports = mongoose.model("RecommendationCache", recommendationCacheSchema);
