const express = require('express');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const mongoSanitize = require('express-mongo-sanitize');
const xss = require('xss-clean');
const hpp = require('hpp');
const cors = require('cors');
const fs = require('fs');
const fetch = require('node-fetch');
const router = express.Router();

const companyRoutes = require('./routes/companyRoutes');
const qrcodeRoutes = require('./routes/qrcodeRoutes');
const productRoutes = require('./routes/productRoutes');
const engagementRoutes = require('./routes/engagementRoutes');
const transferRoutes = require('./routes/transferRoutes');
const uploadRoutes = require('./routes/uploadRoutes');
const userRoutes = require('./routes/userRoutes');
const authRoutes = require('./routes/authRoutes');
const employeeAuthRoutes = require('./routes/employeeAuthRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const aiRoutes = require('./routes/aiRoutes');
const pmcRoutes = require('./routes/pmcRoutes');
const productIdentifierRoutes = require('./routes/productIdentifierRoutes');
const captureRoutes = require('./routes/captureRoutes');
const rfidRoutes = require('./routes/rfidRoutes');
const impinjRoutes = require('./routes/impinjRoutes');
const impinjRestRoutes = require('./routes/impinjRestRoutes');
const impinjLlrpRoutes = require('./routes/impinjLlrpRoutes');
const platformSettingsRoutes = require('./routes/platformSettingsRoutes');
const traceRoutes = require('./routes/traceRoutes');
const securityRoutes = require('./routes/securityRoutes');
const brandRoutes = require('./routes/brandRoutes');
const circularRoutes = require('./routes/circularRoutes');
const rentalRoutes = require('./routes/rentalRoutes');
const secondLifeRoutes = require('./routes/secondLifeRoutes');
const shipmentManifestRoutes = require('./routes/shipmentManifestRoutes');
const mediaRoutes = require('./routes/mediaRoutes');
const globalErrHandler = require('./controllers/errorController');
const AppError = require('./utils/appError');

// Fail fast rather than silently signing JWTs with an insecure default secret.
if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is required');
}

const app = express();

// The API runs behind one nginx proxy (api.innosynch.com), which passes the
// visitor's address in X-Forwarded-For. Without this, req.ip is nginx's
// 127.0.0.1 for everyone, so the per-IP sign-in limits (5 code requests per
// 15 minutes) were shared by all users at once.
app.set('trust proxy', 1);

// CORS configuration - must be before other middleware
app.use(cors({
    origin: '*', // Allow all origins for development/production
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Cache-Control'],
    credentials: false,
    preflightContinue: false,
    optionsSuccessStatus: 204,
    // Browsers may reuse this permission answer for 2 hours (Chrome's
    // limit) instead of asking again before almost every call: each call
    // carries a sign-in token, so without it the admin site and the web app
    // paid an extra round trip (~0.25 s from Japan) per request.
    maxAge: 7200
}));

// Handle preflight requests explicitly
app.options('*', cors({ maxAge: 7200 }));

// Set security HTTP headers (configured to work with CORS)
app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginEmbedderPolicy: false
}));

// Limit request from the same API 
const limiter = rateLimit({
    max: 1000,
    windowMs: 60 * 60 * 1000,
    message: 'Too Many Request from this IP, please try again in an hour'
});
app.use('/api', limiter);
// Polite error messages on every screen (EU audit 2026-12-24).
app.use(require('./utils/politeMessage').politeErrors);

// Body parser, reading data from body into req.body
app.use(express.json({
    limit: '100mb'
}));
app.use(express.urlencoded({limit: '100mb'}));

// Data sanitization against Nosql query injection
app.use(mongoSanitize());

// Data sanitization against XSS(clean user input from malicious HTML code)
app.use(xss());

// Prevent parameter pollution
app.use(hpp());

// Routes
// Connection warm-up for the app's scanner: the app opens the HTTPS
// connection before a code is read, so the product lookup after a scan costs
// one round trip instead of three. No database work, no body.
app.get('/ping', (req: any, res: any) => {
  res.set('Cache-Control', 'no-store');
  res.status(204).end();
});

app.use('/company', companyRoutes);
app.use('/upload', uploadRoutes);
app.use('/qrcode', qrcodeRoutes);
app.use('/user', userRoutes);
app.use('/auth', authRoutes);
app.use('/employee-auth', employeeAuthRoutes);
app.use('/engagement', engagementRoutes);
app.use('/transfer', transferRoutes);
app.use('/notification', notificationRoutes);
app.use('/pmc', pmcRoutes);
app.use('/product-identifier', productIdentifierRoutes);
app.use('/captures', captureRoutes);
app.use('/rfid', rfidRoutes);
app.use('/impinj', impinjRoutes);
app.use('/impinj-rest', impinjRestRoutes);
app.use('/impinj-llrp', impinjLlrpRoutes);
app.use('/platform-settings', platformSettingsRoutes);
app.use('/trace', traceRoutes);
app.use('/security', securityRoutes);
app.use('/brand', brandRoutes);
app.use('/circular', circularRoutes);
app.use('/rental', rentalRoutes);
app.use('/secondlife', secondLifeRoutes);
app.use('/shipment-manifest', shipmentManifestRoutes);
app.use('/media', mediaRoutes);
app.use('/', aiRoutes);

// Serve product web page for URL-format QR codes:
//  - /product/:productId/:qrcodeId
// This must be after /qrcode routes but before the catch-all route
app.get('/product/:productId/:qrcodeId', (req: any, res: any) => {
    const { productId, qrcodeId } = req.params;
    const path = require('path');
    const htmlPath = path.join(__dirname, '../app/public/product.html');
    const fs = require('fs');
    
    if (fs.existsSync(htmlPath)) {
        // Read and serve the HTML file
        let html = fs.readFileSync(htmlPath, 'utf8');
        res.setHeader('Content-Type', 'text/html');
        res.send(html);
    } else {
        // Fallback: return a simple HTML response
        res.setHeader('Content-Type', 'text/html');
        res.send(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>Product Details</title>
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <style>
                    body { font-family: Arial, sans-serif; padding: 20px; }
                    .error { color: red; }
                </style>
            </head>
            <body>
                <h1>Product Details</h1>
                <p>Loading product information for key: ${productId}/${qrcodeId}</p>
                <div id="content"></div>
                <script>
                    const productId = '${productId}';
                    const qrcodeId = '${qrcodeId}';
                    // Use same-origin in hosted environments to avoid cross-origin/CORS issues.
                    const API_BASE_URL = '/';
                    const endpoint = 'qrcode/public/' + encodeURIComponent(productId) + '/' + encodeURIComponent(qrcodeId);
                    fetch(API_BASE_URL + endpoint)
                        .then(res => res.json())
                        .then(data => {
                            if (data.status === 'success') {
                                document.getElementById('content').innerHTML = 
                                    '<h2>' + (data.data.name || 'Product') + '</h2>' +
                                    '<p><strong>Model:</strong> ' + (data.data.model || 'N/A') + '</p>' +
                                    '<p>' + (data.data.detail || 'No description available') + '</p>';
                            } else {
                                document.getElementById('content').innerHTML = 
                                    '<p class="error">Error: ' + (data.message || 'Product not found') + '</p>';
                            }
                        })
                        .catch(err => {
                            document.getElementById('content').innerHTML = 
                                '<p class="error">Error loading product: ' + err.message + '</p>';
                        });
                </script>
            </body>
            </html>
        `);
    }
});

// Product management routes (must be after web product route to avoid route conflicts)
app.use('/product', productRoutes);

// Serve uploaded files - use absolute path
const path = require('path');
const uploadsPath = path.join(__dirname, 'uploads');
const remoteFilesBaseUrl = process.env.REMOTE_FILES_BASE_URL || 'https://api.innosynch.com/files';

// Uploaded files never change: each gets a new unique name (time + uniqid,
// see utils/upload), so browsers and the app may keep them for a year
// instead of asking again for every photo on every view (2026-12-11).
const UPLOAD_CACHE = 'public, max-age=31536000, immutable';

// File fallback: if local upload is missing, proxy it from the VPS file host.
// ?w=<width>: a smaller copy for lists, cards and phone screens (a 1600 px
// product photo of 330 KB is ~50 KB at 640 px). Made once with sharp, kept
// in uploads/_sized/<width>/, then served from disk. Only these widths, so
// nobody can fill the disk with sizes; anything sharp cannot read (video,
// PDF, SVG, GIF) is served as the original.
const SIZED_WIDTHS = [160, 320, 480, 640, 960, 1280];
const SIZABLE = /\.(jpe?g|png|webp)$/i;
const sizingNow = new Map<string, Promise<string | null>>();
const sizedCopy = (localFilePath: string, safeFilename: string, width: number): Promise<string | null> => {
    const out = path.join(uploadsPath, '_sized', String(width), `${safeFilename}.webp`);
    if (fs.existsSync(out)) return Promise.resolve(out);
    const key = `${width}/${safeFilename}`;
    if (!sizingNow.has(key)) {
        const job = (async () => {
            try {
                const sharp = require('sharp');
                await fs.promises.mkdir(path.dirname(out), { recursive: true });
                const tmp = `${out}.${process.pid}.tmp`;
                await sharp(localFilePath).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 80 }).toFile(tmp);
                await fs.promises.rename(tmp, out);
                return out;
            } catch (error) {
                console.error('Sized copy failed:', safeFilename, width, (error as any)?.message);
                return null;
            } finally {
                sizingNow.delete(key);
            }
        })();
        sizingNow.set(key, job);
    }
    return sizingNow.get(key) as Promise<string | null>;
};

app.get('/files/:filename', async (req: any, res: any, next: any) => {
    try {
        const safeFilename = path.basename(req.params.filename || '');
        const localFilePath = path.join(uploadsPath, safeFilename);

        if (fs.existsSync(localFilePath)) {
            const width = Number(req.query?.w);
            if (SIZED_WIDTHS.includes(width) && SIZABLE.test(safeFilename)) {
                const sized = await sizedCopy(localFilePath, safeFilename, width);
                if (sized) return res.sendFile(sized, { headers: { 'Cache-Control': UPLOAD_CACHE, 'Content-Type': 'image/webp' }, cacheControl: false });
            }
            return res.sendFile(localFilePath, { headers: { 'Cache-Control': UPLOAD_CACHE }, cacheControl: false });
        }

        const remoteUrl = `${remoteFilesBaseUrl}/${encodeURIComponent(safeFilename)}`;
        const remoteResponse = await fetch(remoteUrl);

        if (!remoteResponse.ok) {
            return res.status(404).json({
                status: 'fail',
                message: 'File not found'
            });
        }

        const contentType = remoteResponse.headers.get('content-type') || 'application/octet-stream';
        const fileBuffer = await remoteResponse.buffer();
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', UPLOAD_CACHE);
        return res.send(fileBuffer);
    } catch (error) {
        return next(error);
    }
});

app.use('/files', express.static(uploadsPath));

// Staff photos (signed links only) and the ready-made avatars.
app.get('/private-file/:name', require('./utils/privateFiles').servePrivatePhoto);
app.use('/avatars', express.static([path.join(__dirname, 'assets/avatars'), path.join(__dirname, '../assets/avatars')].find((d: string) => fs.existsSync(d)) || 'assets/avatars', { maxAge: '30d', fallthrough: false }));

// Scan labels (services/scanLabels): the product pictures the scan pages show
// and the code index. A missing label is a plain fast 404 (= not one of our
// codes), never fetched from elsewhere. Pictures are requested with ?v=<hash
// of their text>, so they may be cached for a year; the index is revalidated.
app.use('/labels', express.static(path.join(uploadsPath, 'labels'), {
    fallthrough: false,
    setHeaders: (res: any, filePath: string) => {
        res.setHeader('Cache-Control', filePath.endsWith('.json') ? 'no-cache' : 'public, max-age=31536000, immutable');
    },
}));

//handle undefined Routes
app.use('*', (req: any, res: any, next: any) => {
    console.log(req.params);
    const err = new AppError(404, 'fail', 'undefined route');
    next(err, req, res, next);
});

app.use(globalErrHandler);

module.exports = app;