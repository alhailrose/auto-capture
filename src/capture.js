const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const config = require('../config.json');

// Utility functions
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function sanitizeFilename(name) {
    return name.replace(/[^a-z0-9]/gi, '_').toLowerCase();
}

function getTimestamp() {
    const now = new Date();
    return now.toISOString().split('T')[0]; // YYYY-MM-DD
}

// Parse date string to Grafana format (timestamp or relative)
function parseTimeArg(timeStr) {
    // If already in Grafana format (now-7d, now, etc), return as-is
    if (timeStr.startsWith('now')) {
        return timeStr;
    }
    // If it's a date like 2026-01-05, convert to timestamp
    const date = new Date(timeStr);
    if (!isNaN(date.getTime())) {
        return date.getTime().toString();
    }
    return timeStr;
}

// Format timestamp for display
function formatTimeForDisplay(timeStr) {
    if (timeStr.startsWith('now')) {
        return timeStr;
    }
    const ts = parseInt(timeStr);
    if (!isNaN(ts)) {
        return new Date(ts).toISOString().split('T')[0];
    }
    return timeStr;
}

// Main capture class
class GrafanaCapture {
    constructor(timeFrom = null, timeTo = null) {
        this.browser = null;
        this.context = null;
        this.page = null;
        this.outputDir = path.resolve(config.capture.outputDir);
        // Time range settings
        this.timeFrom = timeFrom || config.capture.timeRange;
        this.timeTo = timeTo || 'now';
    }

    async init() {
        console.log('🚀 Initializing browser...');
        this.browser = await chromium.launch({
            headless: false, // Set to true for production
            slowMo: 100
        });
        this.context = await this.browser.newContext({
            viewport: config.capture.viewport
        });
        this.page = await this.context.newPage();

        // Ensure output directory exists
        if (!fs.existsSync(this.outputDir)) {
            fs.mkdirSync(this.outputDir, { recursive: true });
        }
    }

    async login() {
        console.log('🔐 Logging in to Grafana...');
        await this.page.goto(`${config.grafana.baseUrl}/login`);
        await this.page.waitForLoadState('networkidle');

        // Fill login form
        await this.page.fill('input[name="user"]', config.grafana.username);
        await this.page.fill('input[name="password"]', config.grafana.password);
        await this.page.click('button[type="submit"]');

        // Wait for redirect after login
        await this.page.waitForLoadState('networkidle');
        await sleep(2000);
        console.log('✅ Login successful!');
    }

    async discoverDashboards() {
        console.log('🔍 Discovering all dashboards...');
        const dashboards = [];

        // Navigate to dashboards page
        await this.page.goto(`${config.grafana.baseUrl}/api/search?type=dash-db`);
        await this.page.waitForLoadState('networkidle');

        // Get JSON response with all dashboards
        const content = await this.page.content();
        const jsonMatch = content.match(/<pre[^>]*>([\s\S]*?)<\/pre>/);

        if (jsonMatch) {
            try {
                const data = JSON.parse(jsonMatch[1]);
                for (const item of data) {
                    dashboards.push({
                        uid: item.uid,
                        title: item.title,
                        url: `${config.grafana.baseUrl}${item.url}`,
                        folderTitle: item.folderTitle || 'General'
                    });
                }
            } catch (e) {
                console.error('Error parsing dashboard list:', e);
            }
        }

        console.log(`📊 Found ${dashboards.length} dashboards`);
        return dashboards;
    }

    async setTimeRange() {
        console.log('⏰ Setting time range to Last 7 days...');
        try {
            // Click on time picker
            await this.page.click('[data-testid="data-testid TimePicker button"]', { timeout: 5000 });
            await sleep(500);

            // Click on "Last 7 days" option
            await this.page.click('text=Last 7 days', { timeout: 3000 });
            await sleep(1000);
        } catch (e) {
            console.log('   Using URL parameter for time range instead');
        }
    }

    async waitForPanelsToLoad() {
        console.log('   ⏳ Waiting for panels to load...');

        // Wait for initial network idle
        await this.page.waitForLoadState('networkidle');

        // Wait for loading spinners to disappear
        try {
            // Wait for any loading indicators to appear and then disappear
            await this.page.waitForSelector('.panel-loading', { state: 'hidden', timeout: 30000 }).catch(() => { });
            await this.page.waitForSelector('[class*="loading"]', { state: 'hidden', timeout: 10000 }).catch(() => { });
            await this.page.waitForSelector('.spinner', { state: 'hidden', timeout: 10000 }).catch(() => { });
            await this.page.waitForSelector('[data-testid="data-testid Panel loading bar"]', { state: 'hidden', timeout: 30000 }).catch(() => { });
        } catch (e) {
            // Ignore timeout errors for loading indicators
        }

        // Wait for panel content to be visible
        try {
            await this.page.waitForSelector('.panel-content', { state: 'visible', timeout: 15000 }).catch(() => { });
            await this.page.waitForSelector('[class*="panel-container"]', { state: 'visible', timeout: 10000 }).catch(() => { });
        } catch (e) {
            // Panel selectors might vary
        }

        // Additional wait to ensure all data is rendered
        await sleep(config.capture.waitForPanels);

        // Final network idle check after all loading
        await this.page.waitForLoadState('networkidle').catch(() => { });

        // Extra buffer time for complex visualizations
        await sleep(3000);

        console.log('   ✅ Panels loaded');
    }

    async captureDashboard(dashboard) {
        const { uid, title, url, folderTitle } = dashboard;
        console.log(`📸 Capturing: ${folderTitle} / ${title}`);

        // Navigate to dashboard with time range parameter
        const dashboardUrl = `${url}?from=${this.timeFrom}&to=${this.timeTo}&kiosk`;
        await this.page.goto(dashboardUrl, {
            waitUntil: 'networkidle',
            timeout: 60000
        });

        // Wait for panels to fully load
        await this.waitForPanelsToLoad();

        // Create folder structure
        const folderPath = path.join(this.outputDir, sanitizeFilename(folderTitle));
        if (!fs.existsSync(folderPath)) {
            fs.mkdirSync(folderPath, { recursive: true });
        }

        // Generate filename
        const timestamp = getTimestamp();
        const filename = `${sanitizeFilename(title)}_${timestamp}.png`;
        const filepath = path.join(folderPath, filename);

        // Take screenshot
        await this.page.screenshot({
            path: filepath,
            fullPage: config.capture.fullPage
        });

        console.log(`   ✅ Saved: ${filepath}`);
        return filepath;
    }

    async capturePanelsByTitle(dashboard, panelPatterns, variables = null, varLabel = null) {
        const { uid, title, url, folderTitle } = dashboard;
        const varInfo = varLabel ? ` (${varLabel})` : '';
        console.log(`📸 Capturing panels: ${folderTitle} / ${title}${varInfo}`);

        // Build URL with time range and variables
        let dashboardUrl = `${url}?from=${this.timeFrom}&to=${this.timeTo}`;

        if (variables) {
            for (const [key, value] of Object.entries(variables)) {
                dashboardUrl += `&${key}=${encodeURIComponent(value)}`;
            }
        }

        await this.page.goto(dashboardUrl, {
            waitUntil: 'networkidle',
            timeout: 60000
        });

        // Wait for panels to fully load
        await this.waitForPanelsToLoad();

        // Create folder structure
        const folderPath = path.join(this.outputDir, sanitizeFilename(folderTitle));
        if (!fs.existsSync(folderPath)) {
            fs.mkdirSync(folderPath, { recursive: true });
        }

        const timestamp = getTimestamp();

        // Find all matching panels and their bounding boxes
        const panelElements = [];
        const foundPatterns = [];

        for (const pattern of panelPatterns) {
            try {
                // Find panel by title text using multiple selectors
                let panel = await this.page.$(`div.react-grid-item:has-text("${pattern}")`);

                if (!panel) {
                    panel = await this.page.$(`[data-testid*="${pattern}"]`);
                }

                if (!panel) {
                    // Try finding by panel header
                    panel = await this.page.$(`section:has(h6:has-text("${pattern}"))`);
                }

                if (panel) {
                    panelElements.push(panel);
                    foundPatterns.push(pattern);
                    console.log(`   ✅ Found panel: ${pattern}`);
                } else {
                    console.log(`   ⚠️ Panel not found: ${pattern}`);
                }
            } catch (error) {
                console.log(`   ⚠️ Error finding panel ${pattern}: ${error.message}`);
            }
        }

        if (panelElements.length === 0) {
            console.log(`   ❌ No panels found for capture`);
            return [{ success: false, panel: panelPatterns.join(','), error: 'No panels found' }];
        }

        // Try to find the submenu/variable header to include in capture
        let submenuTop = 0;
        try {
            const submenu = await this.page.$('.submenu-controls, [data-testid="data-testid Dashboard submenu"], .dashboard-row, [aria-label="Dashboard submenu"]');
            if (submenu) {
                const submenuBox = await submenu.boundingBox();
                if (submenuBox) {
                    // Start capture from top of submenu
                    submenuTop = submenuBox.y;
                }
            }
        } catch (e) {
            // If can't find submenu, we'll start from above the panels
        }

        // Calculate combined bounding box for all panels
        let minX = Infinity, minY = Infinity, maxX = 0, maxY = 0;

        for (const panel of panelElements) {
            const box = await panel.boundingBox();
            if (box) {
                minX = Math.min(minX, box.x);
                minY = Math.min(minY, box.y);
                maxX = Math.max(maxX, box.x + box.width);
                maxY = Math.max(maxY, box.y + box.height);
            }
        }

        // Include header area in the capture
        // If submenu found, start from its top; otherwise start 100px above panels
        const captureFromY = submenuTop > 0 ? Math.max(0, submenuTop - 5) : Math.max(0, minY - 100);

        // Add some padding
        const padding = 10;
        minX = Math.max(0, minX - padding);
        maxX = maxX + padding;
        maxY = maxY + padding;

        // Generate filename for combined panels
        const panelNames = foundPatterns.map(p => sanitizeFilename(p)).join('_');
        let filename;
        if (varLabel) {
            filename = `${sanitizeFilename(title)}_${panelNames}_${sanitizeFilename(varLabel)}_${timestamp}.png`;
        } else {
            filename = `${sanitizeFilename(title)}_${panelNames}_${timestamp}.png`;
        }
        const filepath = path.join(folderPath, filename);

        // Take screenshot of the combined area (including header with variable name)
        await this.page.screenshot({
            path: filepath,
            clip: {
                x: minX,
                y: captureFromY,
                width: maxX - minX,
                height: maxY - captureFromY
            }
        });

        console.log(`   ✅ Combined panels saved: ${filepath}`);
        return [{ success: true, panel: foundPatterns.join(','), filepath }];
    }

    async captureAll(folderFilter = null) {
        await this.init();
        await this.login();

        let dashboards = await this.discoverDashboards();

        // Apply folder filter if specified
        if (folderFilter && folderFilter.length > 0) {
            const filters = folderFilter.map(f => f.toLowerCase());
            dashboards = dashboards.filter(d => {
                const folder = d.folderTitle.toLowerCase();
                return filters.some(f => folder.includes(f));
            });
            console.log(`📁 Filtered to ${dashboards.length} dashboards in folders: ${folderFilter.join(', ')}`);
        }

        const results = [];

        for (let i = 0; i < dashboards.length; i++) {
            const dashboard = dashboards[i];
            console.log(`\n[${i + 1}/${dashboards.length}]`);

            try {
                const filepath = await this.captureDashboard(dashboard);
                results.push({ success: true, dashboard: dashboard.title, filepath });
            } catch (error) {
                console.error(`   ❌ Failed: ${error.message}`);
                results.push({ success: false, dashboard: dashboard.title, error: error.message });
            }
        }

        await this.close();
        return results;
    }

    async captureFromTarget(targetFile, folderFilter = null, panelPatterns = null) {
        await this.init();
        await this.login();

        // Load target dashboard list
        const targetPath = path.resolve(targetFile);
        if (!fs.existsSync(targetPath)) {
            throw new Error(`Target file not found: ${targetPath}`);
        }
        let targetList = JSON.parse(fs.readFileSync(targetPath, 'utf8'));

        // Filter by folder if specified
        if (folderFilter && folderFilter.length > 0) {
            const filters = folderFilter.map(f => f.toLowerCase());
            targetList = targetList.filter(group => {
                return filters.some(f => group.folder.toLowerCase().includes(f) || f.includes(group.folder.toLowerCase()));
            });
            console.log(`📁 Filtered to folders: ${targetList.map(g => g.folder).join(', ')}`);
        }

        // Discover all dashboards from Grafana
        let allDashboards = await this.discoverDashboards();

        // Build capture tasks with variables
        const captureTasks = [];

        for (const group of targetList) {
            const folder = group.folder;

            for (const dashConfig of group.dashboards) {
                const dashName = typeof dashConfig === 'string' ? dashConfig : dashConfig.name;
                const variables = typeof dashConfig === 'object' ? dashConfig.variables : null;

                // Find matching dashboard from Grafana
                const matchedDash = allDashboards.find(d => {
                    const folderMatch = d.folderTitle.toLowerCase() === folder.toLowerCase() ||
                        d.folderTitle.toLowerCase().includes(folder.toLowerCase()) ||
                        folder.toLowerCase().includes(d.folderTitle.toLowerCase());
                    const titleMatch = d.title.toLowerCase() === dashName.toLowerCase() ||
                        d.title.toLowerCase().includes(dashName.toLowerCase()) ||
                        dashName.toLowerCase().includes(d.title.toLowerCase());
                    return folderMatch && titleMatch;
                });

                if (!matchedDash) {
                    console.log(`⚠️ Dashboard not found: ${folder} / ${dashName}`);
                    continue;
                }

                // If no variables, add single capture task
                if (!variables) {
                    captureTasks.push({
                        dashboard: matchedDash,
                        variables: null,
                        varLabel: null
                    });
                } else {
                    // Create capture task for each variable combination
                    const varKeys = Object.keys(variables);
                    for (const varKey of varKeys) {
                        const varValues = variables[varKey];
                        for (const varValue of varValues) {
                            captureTasks.push({
                                dashboard: matchedDash,
                                variables: { [varKey]: varValue },
                                varLabel: varValue
                            });
                        }
                    }
                }
            }
        }

        console.log(`🎯 Created ${captureTasks.length} capture tasks`);
        if (panelPatterns && panelPatterns.length > 0) {
            console.log(`🎯 Panel filter: ${panelPatterns.join(', ')}`);
        }

        const results = [];

        for (let i = 0; i < captureTasks.length; i++) {
            const task = captureTasks[i];
            const { dashboard, variables, varLabel } = task;

            console.log(`\n[${i + 1}/${captureTasks.length}]`);

            try {
                if (panelPatterns && panelPatterns.length > 0) {
                    // Capture only specific panels
                    const panelResults = await this.capturePanelsByTitle(dashboard, panelPatterns, variables, varLabel);
                    for (const pr of panelResults) {
                        results.push({
                            success: pr.success,
                            dashboard: dashboard.title,
                            folder: dashboard.folderTitle,
                            variable: varLabel,
                            panel: pr.panel,
                            filepath: pr.filepath,
                            error: pr.error
                        });
                    }
                } else {
                    // Capture full dashboard
                    const filepath = await this.captureDashboardWithVars(dashboard, variables, varLabel);
                    results.push({
                        success: true,
                        dashboard: dashboard.title,
                        folder: dashboard.folderTitle,
                        variable: varLabel,
                        filepath
                    });
                }
            } catch (error) {
                console.error(`   ❌ Failed: ${error.message}`);
                results.push({
                    success: false,
                    dashboard: dashboard.title,
                    folder: dashboard.folderTitle,
                    variable: varLabel,
                    error: error.message
                });
            }
        }

        await this.close();
        return results;
    }

    async captureDashboardWithVars(dashboard, variables, varLabel) {
        const { uid, title, url, folderTitle } = dashboard;
        const varInfo = varLabel ? ` (${varLabel})` : '';
        console.log(`📸 Capturing: ${folderTitle} / ${title}${varInfo}`);

        // Build URL with time range and variables
        let dashboardUrl = `${url}?from=${this.timeFrom}&to=${this.timeTo}&kiosk`;

        if (variables) {
            for (const [key, value] of Object.entries(variables)) {
                dashboardUrl += `&${key}=${encodeURIComponent(value)}`;
            }
        }

        await this.page.goto(dashboardUrl, {
            waitUntil: 'networkidle',
            timeout: 60000
        });

        // Wait for panels to fully load
        await this.waitForPanelsToLoad();

        // Create folder structure
        const folderPath = path.join(this.outputDir, sanitizeFilename(folderTitle));
        if (!fs.existsSync(folderPath)) {
            fs.mkdirSync(folderPath, { recursive: true });
        }

        // Generate filename with variable label
        const timestamp = getTimestamp();
        let filename;
        if (varLabel) {
            filename = `${sanitizeFilename(title)}_${sanitizeFilename(varLabel)}_${timestamp}.png`;
        } else {
            filename = `${sanitizeFilename(title)}_${timestamp}.png`;
        }
        const filepath = path.join(folderPath, filename);

        // Take screenshot
        await this.page.screenshot({
            path: filepath,
            fullPage: config.capture.fullPage
        });

        console.log(`   ✅ Saved: ${filepath}`);
        return filepath;
    }

    async captureSingle(dashboardUrl) {
        await this.init();
        await this.login();

        // Navigate to specific dashboard
        const urlWithTimeRange = `${dashboardUrl}?from=${this.timeFrom}&to=${this.timeTo}&kiosk`;
        await this.page.goto(urlWithTimeRange, {
            waitUntil: 'networkidle',
            timeout: 60000
        });

        // Wait for panels to fully load
        await this.waitForPanelsToLoad();

        const timestamp = getTimestamp();
        const filename = `dashboard_${timestamp}.png`;
        const filepath = path.join(this.outputDir, filename);

        await this.page.screenshot({
            path: filepath,
            fullPage: config.capture.fullPage
        });

        console.log(`✅ Saved: ${filepath}`);
        await this.close();
        return filepath;
    }

    async close() {
        console.log('\n🔚 Closing browser...');
        if (this.browser) {
            await this.browser.close();
        }
    }
}

// CLI handling
async function main() {
    const args = process.argv.slice(2);

    // Parse time range arguments
    let timeFrom = null;
    let timeTo = null;

    const fromIndex = args.indexOf('--from');
    if (fromIndex !== -1 && args[fromIndex + 1]) {
        timeFrom = parseTimeArg(args[fromIndex + 1]);
    }

    const toIndex = args.indexOf('--to');
    if (toIndex !== -1 && args[toIndex + 1]) {
        timeTo = parseTimeArg(args[toIndex + 1]);
    }

    const capture = new GrafanaCapture(timeFrom, timeTo);

    // Display time range info
    console.log(`📅 Time range: ${formatTimeForDisplay(capture.timeFrom)} → ${formatTimeForDisplay(capture.timeTo)}`);

    try {
        if (args.includes('--single')) {
            const urlIndex = args.indexOf('--url');
            if (urlIndex !== -1 && args[urlIndex + 1]) {
                await capture.captureSingle(args[urlIndex + 1]);
            } else {
                console.error('Usage: npm run capture:single -- --url <dashboard_url>');
            }
        } else if (args.includes('--discover')) {
            // Just discover and list all dashboards
            await capture.init();
            await capture.login();
            const dashboards = await capture.discoverDashboards();

            console.log('\n📋 Dashboard List:');
            console.log(JSON.stringify(dashboards, null, 2));

            // Save to file
            fs.writeFileSync(
                path.join(__dirname, 'dashboards.json'),
                JSON.stringify(dashboards, null, 2)
            );
            console.log('\n✅ Dashboard list saved to src/dashboards.json');

            await capture.close();
        } else if (args.includes('--target')) {
            // Capture from target-dashboards.json with optional folder filter
            const targetIndex = args.indexOf('--target');
            const targetFile = path.join(__dirname, 'target-dashboards.json');

            // Check for folder filter
            let folderFilter = null;
            const folderIndex = args.indexOf('--folder');
            if (folderIndex !== -1 && args[folderIndex + 1]) {
                folderFilter = args[folderIndex + 1].split(',').map(f => f.trim());
            }

            // Check for panel filter (e.g., --panels "CPU Usage,Memory Usage")
            let panelPatterns = null;
            const panelsIndex = args.indexOf('--panels');
            if (panelsIndex !== -1 && args[panelsIndex + 1]) {
                panelPatterns = args[panelsIndex + 1].split(',').map(p => p.trim());
            }

            const results = await capture.captureFromTarget(targetFile, folderFilter, panelPatterns);

            // Summary
            const successful = results.filter(r => r.success).length;
            const failed = results.filter(r => !r.success).length;

            console.log('\n📊 Capture Summary:');
            console.log(`   ✅ Successful: ${successful}`);
            console.log(`   ❌ Failed: ${failed}`);
            console.log(`   📁 Output folder: ${capture.outputDir}`);
        } else {
            // Check for folder filter
            let folderFilter = null;
            const folderIndex = args.indexOf('--folder');
            if (folderIndex !== -1 && args[folderIndex + 1]) {
                // Support comma-separated folders
                folderFilter = args[folderIndex + 1].split(',').map(f => f.trim());
            }

            // Capture dashboards (optionally filtered)
            const results = await capture.captureAll(folderFilter);

            // Summary
            const successful = results.filter(r => r.success).length;
            const failed = results.filter(r => !r.success).length;

            console.log('\n📊 Capture Summary:');
            console.log(`   ✅ Successful: ${successful}`);
            console.log(`   ❌ Failed: ${failed}`);
            console.log(`   📁 Output folder: ${capture.outputDir}`);
        }
    } catch (error) {
        console.error('Fatal error:', error);
        await capture.close();
        process.exit(1);
    }
}

main();
