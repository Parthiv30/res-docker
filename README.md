# Responsive Doctor

A local Chrome and Brave extension for finding responsive layout problems. Scan a page across multiple viewport sizes, review grouped findings in the diagnostic studio, and locate affected elements on the live page.

## Install from source

Use Chrome 125 or later, or a recent desktop version of Brave. Building requires Node.js 20.19+ on the Node 20 line, or Node.js 22.12 or later.

```sh
git clone https://github.com/Parthiv30/res-docker.git
cd res-docker
npm ci
npm run build
```

1. Open `chrome://extensions` in Chrome or `brave://extensions` in Brave.
2. Turn on **Developer mode**, choose **Load unpacked**, and select the generated `dist/` folder.
3. Open an HTTP or HTTPS website, including localhost. Open **Responsive Doctor** from the toolbar, pick your viewport widths, and select **Run scan**.
4. Select **Dashboard** from the extension to review the scan. Turn on **Capture screenshots** before starting a scan if you want the full-page screenshot and magnified inspection view.

## Scan and inspect

- Scan nine preset widths from 320 to 1920 CSS pixels or add custom sizes. A scan accepts up to 16 selected sizes.
- Review findings grouped across viewports, with severity, confidence, measured geometry, computed CSS, and suggested fixes.
- Switch viewports from the device strip. Select a finding to center its marker on the full-page capture and see a magnified crop. Use fit, actual size, zoom, and drag-to-pan to explore the image.
- Filter the findings dock by severity or category. In the inspector, copy a selector or suggested CSS, or use **Locate on website** to highlight the element at the tab’s current width.

On supported pages, the toolbar opens a floating panel with adjustable glass transparency. Starting a scan closes the panel. Progress and cancellation are available from the dashboard or by reopening the toolbar controls.

## What the scanner checks

| Check | Evidence |
| --- | --- |
| Horizontal overflow | Root scroll range and rendered boxes crossing the viewport |
| Element overlap | Intersecting element bounds, after filtering common intentional layering |
| Clipped or overflowing text | Rendered text ranges outside clipping or inline boundaries |
| Grid and flex overflow | Children protruding from horizontally overflowing grid or flex containers |
| Oversized media | Rendered media wider than its parent or viewport |
| Small touch targets | Visible interactive boxes smaller than 24 × 24 CSS pixels at widths up to 768 px |

Findings are heuristic. In particular, wrapped inline links can have intersecting bounding boxes even when their individual text fragments remain separate. Treat an element-overlap flag as a finding to inspect before applying a fix. Older reports may show only the measured intersection. New overlap reports record both element bounds.

The scan covers the main document. It skips iframe interiors and shadow DOM and examines up to 5,500 elements with up to 12 findings per category per viewport. A bounded scroll pass gives lazy content time to render. Infinite feeds or sections that require interaction may continue loading after the scan.

## Screenshots and privacy

Enable screenshots only on pages whose visible content is safe to store locally. The extension masks editable controls and opaque surfaces such as iframes, canvas, and video during capture. It skips the image if the mask cannot be verified. Sensitive information rendered directly as visible text or images may still appear in a screenshot.

Reports and screenshots stay in browser session storage. A new scan replaces the previous report, **Clear results** removes it, and restarting the browser clears the session. Preferences are stored locally. The extension has no backend and sends no page data to an external service. The detector does not read cookies, form values, or browser credentials.

| Permission | Purpose |
| --- | --- |
| `activeTab` | Access the current site after the toolbar is opened |
| `scripting` | Display the isolated controls on the active tab |
| `debugger` | Apply viewport dimensions and capture screenshots through CDP |
| `storage` | Keep preferences and the current report in the browser |

The browser shows a debugger banner during scanning. Keep the source tab open. If the scan cannot attach, close DevTools for that tab and try again.

## Development and verification

| Command | Purpose |
| --- | --- |
| `npm run dev` | Watch and rebuild the unpacked extension on macOS or Windows |
| `npm run build` | Build the extension into `dist/` |
| `npm run typecheck` | Check TypeScript |
| `npm test` | Run mocked Chrome worker tests and studio geometry tests |
| `npm run test:browser` | Run fixture scans using the built extension in a temporary Chrome profile |
| `npm run test:deque` | Scan the public Deque University homepage at 430 × 844 and compare reported overlaps with browser-measured text fragments |
| `npm run fixtures` | Serve manual test fixtures at `http://127.0.0.1:4173` |
| `npm audit` | Query npm’s vulnerability advisory service for the locked dependencies |

Reload the extension after each rebuild. The automated browser tests require a Chrome build that supports the CDP `Extensions.triggerAction` command. Set `CHROME_PATH` to use a different Chrome binary. The fixture suite serves its test pages through CDP. The Deque University comparison needs internet access.

For a manual check, scan [broken.html](fixtures/broken.html) at 320 and 390 px with screenshots enabled. It exercises all six detector categories and includes a finding below the fold. [healthy.html](fixtures/healthy.html) exercises intentional carousel scrolling, layering, and truncation. [private.html](fixtures/private.html) exercises screenshot masking.

### Verification status

The production build, type check, mocked Chrome worker tests, and studio geometry tests passed. Live browser verification remains pending because the development environment aborted Chrome at startup. The dependency audit could not reach the npm registry.

The project uses Vite only as a compiler. The pinned version appears in a [Vite dev-server advisory](https://github.com/vitejs/vite/security/advisories/GHSA-p4f5-76q4-ffq7). The project does not start a Vite dev server and Vite is absent from the bundled extension. Use a patched version if introducing a dev server.
