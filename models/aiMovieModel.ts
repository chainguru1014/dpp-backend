const mongoose = require('mongoose');

// The AI movie of one product (services/aiMovies): made once, when the
// product is registered, then shown to everyone who saved the product.
const aiMovieSchema = new mongoose.Schema({
    product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, unique: true },
    // What it was made from (the photos, the name, the way movies are made):
    // a change makes a new one.
    sig: { type: String, default: '' },
    status: { type: String, enum: ['queued', 'making', 'ready', 'failed'], default: 'queued' },
    file: { type: String, default: '' },
    poster: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
    error: { type: String, default: '' },
    startedAt: { type: Date },
}, { timestamps: true });

module.exports = mongoose.model('AiMovie', aiMovieSchema);
