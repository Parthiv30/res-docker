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

## History, comparison, and live analysis

1. Enable **Save to local history** before a scan, or select **History → Save current scan** afterward. History groups saves by website and page. Search and filter the list, reopen or rename a scan, view its score trend, or rescan its saved page address.
2. Open **Compare** and choose two scans of the same page. Overall scores describe the full scans. The comparable score and issue changes use only matching measured viewport widths and heights. Select a viewport to see both screenshots, finding outlines, and optional pixel differences.
3. Open **Sections** to inspect the measured boundaries, section previews, scores, and findings in page order. Use **Filter audit by section** to narrow the studio or **Locate section** to highlight it in the original tab.
4. Use **Save exclusion** in the finding inspector to ignore an individual issue or mark it as intentional or a false positive. **Preferences** lets you manage selector and rule exclusions and set confidence and severity thresholds by website origin. Run a new scan to apply changes to previous findings.
5. Start **Live monitoring** from the site’s toolbar panel or the dashboard after scanning that page. It checks the current viewport and updates affected layout regions as they change. Page-wide checks catch issues that cross sections. Monitoring starts off, pauses during a manual scan of the monitored tab, and stops when the tab closes or navigates.
6. Open **Export** for JSON, Markdown, standalone HTML, or **Print / PDF**. Open it from **Compare** to export a before-and-after report. Exports omit screenshots and potentially sensitive diagnostic details by default.

The score starts at 100 for each measured viewport. High, medium, and low findings subtract 12, 6, and 2 points respectively, with a 25% reduction for medium-confidence findings. The viewport scores are averaged. Excluded findings contribute zero. Changes with positional-only element IDs, ambiguous matches, changed exclusions, or insufficient coverage are labeled **Unmatched** when the scan cannot establish the classification. Pixel differences also include normal changes in page content.

## What the scanner checks

| Check | Evidence |
| --- | --- |
| Horizontal overflow | Root scroll range and rendered boxes crossing the viewport |
| Element overlap | Intersecting rendered boxes and inline text fragments, after accounting for separate visual layers |
| Clipped or overflowing text | Rendered text ranges outside clipping or inline boundaries |
| Grid and flex overflow | Children protruding from horizontally overflowing grid or flex containers |
| Oversized media | Rendered media wider than its parent or viewport |
| Small touch targets | Visible interactive boxes smaller than 24 × 24 CSS pixels at widths up to 768 px |

Wrapped inline links are compared using individual text fragments. An overlap flag shows the measured region and candidate boxes. Touch-target findings are design recommendations and should be checked against the control’s clickable area and spacing.

The scan covers the main document. It skips iframe interiors and shadow DOM and examines up to 5,500 elements with up to 12 findings per category per viewport. A bounded scroll pass gives lazy content time to render. Infinite feeds or sections that require interaction may continue loading after the scan.

## Screenshots and privacy

Enable screenshots only on pages whose visible content is safe to store locally. The extension masks editable controls and opaque surfaces such as iframes, canvas, and video during capture. It skips the image if the mask cannot be verified. Sensitive information rendered directly as visible text or images may still appear in a screenshot.

| Data | Where it is stored | When it is removed |
| --- | --- | --- |
| Current report and screenshots | Local browser extension session storage | A new scan, **Clear results**, an extension reload, update, or disable, or a browser restart |
| Opt-in saved reports and screenshot files | IndexedDB in the extension’s browser profile | Delete a scan, clear saved history, or reach the retention limit |
| Detection preferences and retention settings | Local browser extension storage | Restore an exclusion or remove the extension’s storage |
| Live readings | Local browser extension session storage | Start a new live session or restart the browser |
| Downloaded reports and PDFs | Your browser’s download location or chosen save location | Manage these files on your device |

History defaults to 25 scans, 30 days, and 80 MiB. The oldest scans are pruned on history access or save when a limit is exceeded. Adjust the limits in **History → Retention**. Clearing the current audit and clearing saved history are separate actions.

The saved page address contains its origin and path. Credentials, query strings, and fragments are stripped. Query-dependent and fragment-dependent pages may reopen in their default state, so check the selected scans before comparing. Page titles, section headings, screenshots, and computed diagnostics can contain visible website details. Redacting a report removes the website information, section names, selectors, and computed CSS from the export. Screenshots are controlled separately and may still show sensitive content when included.

The extension has no backend. Website data and scans remain local. The detector does not read cookies, form values, or browser credentials.

| Permission | Purpose |
| --- | --- |
| `activeTab` | Access the current site after the toolbar is opened |
| `scripting` | Display isolated controls and run opt-in live monitoring on the active tab |
| `debugger` | Apply viewport dimensions and capture screenshots through CDP |
| `storage` | Keep preferences, the current report, and live status in the browser |

The browser shows a debugger banner during scanning. Keep the source tab open. If the scan cannot attach, close DevTools for that tab and try again.

## Development and verification

| Command | Purpose |
| --- | --- |
| `npm run dev` | Watch and rebuild the unpacked extension on macOS or Windows |
| `npm run build` | Build the extension into `dist/` |
| `npm run typecheck` | Check TypeScript |
| `npm test` | Run worker, studio geometry, and Phase 2 logic tests |
| `npm run test:browser` | Run real fixture scans and Phase 2 dashboard checks in a temporary Chrome profile |
| `npm run test:deque` | Scan the public Deque University homepage at 430 × 844 and compare reported overlaps with browser-measured text fragments |
| `npm run fixtures` | Serve manual test fixtures at `http://127.0.0.1:4173` |
| `npm audit` | Query npm’s vulnerability advisory service for the locked dependencies |

Reload the extension after each rebuild. The automated browser tests require a Chrome build that supports the CDP `Extensions.triggerAction` command. Set `CHROME_PATH` to use a different Chrome binary. The fixture suite serves its test pages through CDP. The Deque University comparison needs internet access.

For a manual check, scan [broken.html](fixtures/broken.html) at 320 and 390 px with screenshots enabled. It exercises all six detector categories and includes a finding below the fold. [healthy.html](fixtures/healthy.html) exercises intentional carousel scrolling, layering, and truncation. [private.html](fixtures/private.html) exercises screenshot masking.

### Verification status

The production build, type check, mocked worker tests, studio geometry tests, and Phase 2 logic tests passed. Chrome and Brave exited before loading the extension. A separate Chrome smoke test also exited before rendering a static page with extensions disabled. The dependency audit could not reach the npm registry.

Phase 2 adds no dependencies. All 83 locked dependency entries use the official npm registry and include SHA-512 integrity metadata. The lockfile contains no React Server Components packages, which are the packages covered by the [React Server Components advisory](https://github.com/react/react/security/advisories/GHSA-xqc2-xf4c-x3h3).

The project uses Vite only as a compiler. The pinned version appears in a [Vite dev-server advisory](https://github.com/vitejs/vite/security/advisories/GHSA-p4f5-76q4-ffq7). The project does not start a Vite dev server and Vite is absent from the bundled extension. Use a patched version if introducing a dev server.
