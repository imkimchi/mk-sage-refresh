module.exports = {
  apps: [{
    name: 'sage-refresher',
    script: './sage-token-refresher.js',
    instances: 1,
    exec_mode: 'fork',
    watch: false,
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'production'
    },
    error_file: './logs/sage-refresher-error.log',
    out_file: './logs/sage-refresher-out.log',
    log_file: './logs/sage-refresher.log',
    time: true,
    
    // Restart policy
    restart_delay: 5000,
    max_restarts: 5,
    min_uptime: '10s',
    
    // Auto restart on crash
    autorestart: true,
    
    // Kill timeout
    kill_timeout: 3000,
    
    // Cron restart (optional - restart daily at 3 AM)
    cron_restart: '0 3 * * *'
  }]
};