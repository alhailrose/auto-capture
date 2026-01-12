const { chromium } = require('playwright');
const config = require('../config.json');

async function testLogin() {
    console.log('🧪 Testing Grafana login...');

    const browser = await chromium.launch({ headless: false });
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
        // Navigate to login page
        console.log('📍 Navigating to Grafana...');
        await page.goto(`${config.grafana.baseUrl}/login`);
        await page.waitForLoadState('networkidle');

        // Fill login form
        console.log('🔐 Entering credentials...');
        await page.fill('input[name="user"]', config.grafana.username);
        await page.fill('input[name="password"]', config.grafana.password);
        await page.click('button[type="submit"]');

        // Wait for redirect
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(3000);

        // Check if login successful
        const url = page.url();
        if (url.includes('/login')) {
            console.log('❌ Login failed - still on login page');
        } else {
            console.log('✅ Login successful!');
            console.log(`📍 Current URL: ${url}`);
        }

        // Take screenshot as proof
        await page.screenshot({ path: 'output/login_test.png' });
        console.log('📸 Screenshot saved to output/login_test.png');

    } catch (error) {
        console.error('❌ Error:', error.message);
    } finally {
        await browser.close();
    }
}

testLogin();
