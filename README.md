# Sage OAuth Token Refresher

A standalone Node.js application that handles automatic Sage OAuth token refreshing independently from your main application. Perfect for running on EC2 while your main app is deployed on Vercel.

## Features

- ✅ Automatic token refresh every 3.5 minutes
- ✅ Robust error handling and retry logic
- ✅ MongoDB integration for token persistence
- ✅ PM2 support for production deployment
- ✅ Graceful shutdown handling
- ✅ Status monitoring and logging
- ✅ Rate limit and authentication error handling

## Setup Instructions

### 1. Install Dependencies

```bash
npm install
```

### 2. Environment Configuration

```bash
# Copy the example environment file
cp .env.example .env

# Edit with your Sage credentials
nano .env
```

Required environment variables:
- `SAGE_CLIENT_ID` - Your Sage OAuth client ID
- `SAGE_CLIENT_SECRET` - Your Sage OAuth client secret  
- `MONGODB_URI` - MongoDB connection string
- `SAGE_TOKEN_URL` - Sage token endpoint (default: https://oauth.accounting.sage.com/token)

### 3. Running the Application

#### Development Mode
```bash
npm run dev  # Uses nodemon for auto-restart
```

#### Production Mode (Direct)
```bash
npm start
```

#### Production Mode (PM2)
```bash
# Create logs directory
mkdir -p logs

# Start with PM2
npm run pm2:start

# Check status
pm2 status

# View logs
npm run pm2:logs

# Restart
npm run pm2:restart

# Stop
npm run pm2:stop
```

## How It Works

1. **Database Connection**: Connects to MongoDB using the existing SageToken model
2. **Token Loading**: Loads existing refresh token from database 
3. **Scheduled Refresh**: Refreshes access token every 3.5 minutes (with 30-second buffer)
4. **Error Handling**: Handles rate limits, invalid tokens, and network errors
5. **Automatic Recovery**: Stops after 5 consecutive failures to prevent spam

## Token Refresh Logic

- **Refresh Interval**: 3.5 minutes (safe buffer for 5-minute token expiry)
- **Proactive Check**: Refreshes if token expires within 2 minutes
- **Retry Logic**: Up to 3 attempts with 2-second delays
- **Failure Threshold**: Stops after 5 consecutive failures
- **Error Detection**: Recognizes invalid refresh tokens and stops appropriately

## Monitoring

The script provides:
- **Console Logging**: Real-time status updates
- **PM2 Logs**: Persistent log files in `./logs/` directory
- **Status Reports**: Periodic status summaries every 10 minutes
- **Graceful Shutdown**: Clean exit on SIGINT/SIGTERM

## Integration with Main App

Your main Vercel application can continue using the same MongoDB database for token storage. The refresher ensures tokens are always fresh, and your main app can simply read the current tokens from the database.

## Troubleshooting

### No Refresh Token Found
- Make sure you've completed OAuth authentication in your main app first
- Check that the MongoDB connection is using the same database

### Authentication Errors
- Verify your `SAGE_CLIENT_ID` and `SAGE_CLIENT_SECRET` are correct
- Check if refresh token has been revoked and needs re-authentication

### Connection Issues
- Verify `MONGODB_URI` is correct and accessible from EC2
- Ensure MongoDB allows connections from your EC2 instance

### High CPU/Memory Usage
- Check logs for excessive retry attempts
- Consider increasing refresh interval if needed

## PM2 Management Commands

```bash
# View all processes
pm2 list

# View detailed info
pm2 show sage-refresher

# Monitor in real-time
pm2 monit

# Restart with new environment
pm2 restart sage-refresher --update-env

# Save PM2 configuration
pm2 save

# Auto-start on server boot
pm2 startup
pm2 save
```

## Security Notes

- Store environment variables securely on your EC2 instance
- Use IAM roles for EC2 if accessing AWS services
- Consider VPC security groups for MongoDB access
- Regularly rotate Sage OAuth credentials

## File Structure

```
sage-token-refresher/
├── sage-token-refresher.js    # Main refresher script
├── package.json               # Dependencies and scripts
├── ecosystem.config.js        # PM2 configuration
├── .env.example               # Environment template
├── README.md                  # This documentation
└── logs/                      # PM2 log files (created automatically)
    ├── sage-refresher-error.log
    ├── sage-refresher-out.log
    └── sage-refresher.log
```