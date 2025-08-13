#!/usr/bin/env node

/**
 * Standalone Sage OAuth Token Refresher
 * 
 * This script handles automatic Sage OAuth token refreshing independently 
 * from your main application. Run this on your EC2 instance to ensure 
 * tokens stay fresh even when your main app is deployed on Vercel.
 * 
 * Usage:
 *   node sage-token-refresher.js
 * 
 * Environment Variables Required:
 *   - SAGE_CLIENT_ID
 *   - SAGE_CLIENT_SECRET
 *   - SAGE_TOKEN_URL
 *   - MONGODB_URI (for token storage)
 */

const axios = require('axios');
const mongoose = require('mongoose');
require('dotenv').config();

// Sage Token Schema - matches your existing model
const sageTokenSchema = new mongoose.Schema({
    _id: {
        type: String,
        default: 'sage_tokens'
    },
    accessToken: {
        type: String,
        required: true
    },
    refreshToken: {
        type: String,
        required: true
    },
    tokenExpiry: {
        type: Date,
        required: true
    },
    businessId: {
        type: String,
        required: false
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
}, { _id: false });

sageTokenSchema.pre('save', function(next) {
    this.updatedAt = new Date();
    next();
});

const SageToken = mongoose.model('SageToken', sageTokenSchema);

class SageTokenRefresher {
    constructor() {
        this.clientId = process.env.SAGE_CLIENT_ID;
        this.clientSecret = process.env.SAGE_CLIENT_SECRET;
        this.tokenUrl = process.env.SAGE_TOKEN_URL || 'https://oauth.accounting.sage.com/token';
        this.mongoUri = process.env.MONGODB_URI;
        
        this.intervalId = null;
        this.isRefreshing = false;
        this.refreshIntervalMs = 3.5 * 60 * 1000; // 3.5 minutes
        this.maxRetries = 3;
        this.consecutiveFailures = 0;
        this.maxConsecutiveFailures = 5;

        // Validate environment variables
        if (!this.clientId || !this.clientSecret || !this.mongoUri) {
            console.error('❌ Missing required environment variables:');
            if (!this.clientId) console.error('  - SAGE_CLIENT_ID');
            if (!this.clientSecret) console.error('  - SAGE_CLIENT_SECRET');
            if (!this.mongoUri) console.error('  - MONGODB_URI');
            process.exit(1);
        }

        this.connectToDatabase();
        this.setupGracefulShutdown();
    }

    async connectToDatabase() {
        try {
            await mongoose.connect(this.mongoUri, {
                useNewUrlParser: true,
                useUnifiedTopology: true
            });
            console.log('✅ Connected to MongoDB');
            await this.start();
        } catch (error) {
            console.error('❌ MongoDB connection failed:', error.message);
            process.exit(1);
        }
    }

    async loadTokens() {
        try {
            const tokenDoc = await SageToken.findById('sage_tokens');
            return tokenDoc || null;
        } catch (error) {
            console.error('❌ Error loading tokens:', error.message);
            return null;
        }
    }

    async saveTokens(accessToken, refreshToken, tokenExpiry, businessId) {
        try {
            await SageToken.findByIdAndUpdate(
                'sage_tokens',
                {
                    accessToken,
                    refreshToken,
                    tokenExpiry,
                    businessId,
                    updatedAt: new Date()
                },
                { 
                    upsert: true, 
                    new: true,
                    setDefaultsOnInsert: true 
                }
            );
            console.log('💾 Tokens saved to database');
        } catch (error) {
            console.error('❌ Error saving tokens:', error.message);
            throw error;
        }
    }

    async refreshAccessToken() {
        const tokens = await this.loadTokens();
        if (!tokens || !tokens.refreshToken) {
            throw new Error('No refresh token available');
        }

        const params = new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: this.clientId,
            client_secret: this.clientSecret,
            refresh_token: tokens.refreshToken
        });

        const requestTime = Date.now();
        const response = await axios.post(this.tokenUrl, params.toString(), {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            timeout: 30000
        });

        // Calculate expiry with 10-second buffer
        const expiresInMs = (response.data.expires_in - 10) * 1000;
        const tokenExpiry = new Date(requestTime + expiresInMs);

        console.log('🔄 Token refreshed successfully - expires at:', tokenExpiry.toISOString());

        // Save new tokens
        await this.saveTokens(
            response.data.access_token,
            response.data.refresh_token,
            tokenExpiry,
            tokens.businessId
        );

        return response.data;
    }

    async start() {
        if (this.intervalId) {
            console.log('🔄 Token refresher already running');
            return;
        }

        const tokens = await this.loadTokens();
        if (!tokens || !tokens.refreshToken) {
            console.log('⚠️  No refresh token found in database');
            console.log('Please authenticate your Sage integration first through your main application');
            return;
        }

        console.log('🚀 Starting Sage token refresher');
        console.log(`📅 Refresh interval: ${this.refreshIntervalMs / (60 * 1000)} minutes`);
        
        // Start the interval
        this.intervalId = setInterval(() => this.proactiveRefresh(), this.refreshIntervalMs);

        // Do initial refresh check
        await this.checkAndRefreshIfNeeded();
    }

    stop() {
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
            console.log('🛑 Token refresher stopped');
        }
    }

    async checkAndRefreshIfNeeded() {
        const tokens = await this.loadTokens();
        if (!tokens || !tokens.accessToken || !tokens.refreshToken) {
            return;
        }

        // Check if token expires within the next 2 minutes
        if (tokens.tokenExpiry) {
            const now = new Date();
            const timeUntilExpiry = tokens.tokenExpiry.getTime() - now.getTime();
            const twoMinutes = 2 * 60 * 1000;

            if (timeUntilExpiry <= twoMinutes && timeUntilExpiry > 0) {
                console.log('🔄 Proactive token refresh on startup - expires in', Math.floor(timeUntilExpiry / 1000), 'seconds');
                await this.proactiveRefresh();
            } else if (timeUntilExpiry <= 0) {
                console.log('🚨 Token already expired on startup - forcing refresh');
                await this.proactiveRefresh();
            } else {
                console.log('✅ Token is valid for', Math.floor(timeUntilExpiry / (60 * 1000)), 'more minutes');
            }
        }
    }

    async proactiveRefresh() {
        if (this.isRefreshing) {
            console.log('⏳ Refresh already in progress, skipping...');
            return;
        }

        const tokens = await this.loadTokens();
        if (!tokens || !tokens.refreshToken) {
            console.log('⚠️  No refresh token available');
            this.consecutiveFailures++;
            if (this.consecutiveFailures >= this.maxConsecutiveFailures) {
                console.error(`❌ Too many consecutive failures without refresh token (${this.consecutiveFailures}). Stopping.`);
                this.stop();
            }
            return;
        }

        // Stop if too many consecutive failures
        if (this.consecutiveFailures >= this.maxConsecutiveFailures) {
            console.error(`❌ Too many consecutive failures (${this.consecutiveFailures}). Stopping.`);
            this.stop();
            return;
        }

        this.isRefreshing = true;
        let lastError = null;
        let success = false;

        // Retry mechanism
        for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
            try {
                await this.refreshAccessToken();
                success = true;
                this.consecutiveFailures = 0; // Reset on success
                break;
            } catch (error) {
                lastError = error;
                console.error(`⚠️  Refresh attempt ${attempt}/${this.maxRetries} failed:`, error.message);

                if (attempt < this.maxRetries) {
                    console.log('⏳ Waiting 2 seconds before retry...');
                    await this.delay(2000);
                }
            }
        }

        if (!success && lastError) {
            this.consecutiveFailures++;
            console.error(`❌ Token refresh failed after ${this.maxRetries} attempts:`, lastError.message);
            console.error(`Consecutive failures: ${this.consecutiveFailures}/${this.maxConsecutiveFailures}`);

            // Handle specific error cases
            const errMsg = (lastError.message || '').toLowerCase();
            const errDesc = (lastError.response?.data?.error_description || '').toLowerCase();
            const isExplicitInvalidRefresh =
                errDesc.includes('refresh_token is invalid') ||
                errDesc.includes('invalid refresh token') ||
                errDesc.includes('refresh token has been revoked');

            if (isExplicitInvalidRefresh) {
                console.error('🔐 Invalid refresh token detected. Stopping refresher.');
                console.error('Please re-authenticate through your main application.');
                this.stop();
            } else if (lastError.response?.status === 401) {
                console.error('🔐 Authentication failed (401). Stopping refresher.');
                this.stop();
            } else if (lastError.response?.status === 429) {
                console.error('⏱️  Rate limit reached. Will retry on next interval.');
            }
        }

        this.isRefreshing = false;
    }

    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    isRunning() {
        return this.intervalId !== null;
    }

    getStatus() {
        return {
            isRunning: this.isRunning(),
            isRefreshing: this.isRefreshing,
            consecutiveFailures: this.consecutiveFailures,
            maxConsecutiveFailures: this.maxConsecutiveFailures,
            refreshIntervalMinutes: this.refreshIntervalMs / (60 * 1000)
        };
    }

    setupGracefulShutdown() {
        const shutdown = () => {
            console.log('\n📴 Shutting down gracefully...');
            this.stop();
            mongoose.connection.close();
            process.exit(0);
        };

        process.on('SIGINT', shutdown);
        process.on('SIGTERM', shutdown);
        process.on('uncaughtException', (error) => {
            console.error('💥 Uncaught Exception:', error);
            shutdown();
        });
        process.on('unhandledRejection', (reason, promise) => {
            console.error('💥 Unhandled Rejection at:', promise, 'reason:', reason);
            shutdown();
        });
    }
}

// Status monitoring endpoint (optional)
async function showStatus(refresher) {
    const tokens = await refresher.loadTokens();
    const status = refresher.getStatus();
    
    console.log('\n📊 Current Status:');
    console.log('  Running:', status.isRunning ? '✅' : '❌');
    console.log('  Refreshing:', status.isRefreshing ? '⏳' : '✅');
    console.log('  Consecutive failures:', status.consecutiveFailures);
    console.log('  Refresh interval:', status.refreshIntervalMinutes, 'minutes');
    
    if (tokens) {
        const now = new Date();
        const timeUntilExpiry = tokens.tokenExpiry ? tokens.tokenExpiry.getTime() - now.getTime() : 0;
        console.log('  Token expires in:', Math.floor(timeUntilExpiry / (60 * 1000)), 'minutes');
        console.log('  Token expiry:', tokens.tokenExpiry?.toISOString());
        console.log('  Business ID:', tokens.businessId || 'Not set');
    } else {
        console.log('  ❌ No tokens found in database');
    }
    console.log('');
}

// Main execution
async function main() {
    console.log('🚀 Starting Sage OAuth Token Refresher');
    console.log('=====================================');
    
    const refresher = new SageTokenRefresher();
    
    // Show status every 10 minutes
    setInterval(() => showStatus(refresher), 10 * 60 * 1000);
    
    // Show initial status after 5 seconds
    setTimeout(() => showStatus(refresher), 5000);
}

// Start the application
if (require.main === module) {
    main().catch(error => {
        console.error('💥 Application failed to start:', error);
        process.exit(1);
    });
}

module.exports = SageTokenRefresher;