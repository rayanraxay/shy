"""Run with Python Playwright and Chromium against the checkout or a supplied Pages URL."""
from pathlib import Path
import json
import re
import sys

from playwright.sync_api import expect, sync_playwright

url = sys.argv[1] if len(sys.argv) > 1 else (Path(__file__).resolve().parents[1] / 'docs/index.html').as_uri()
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome' if sys.platform == 'win32' else 'chromium')
    for width, touch in [(1280, False), (320, True)]:
        page = browser.new_page(viewport={'width': width, 'height': 800}, has_touch=touch,
                                is_mobile=touch, color_scheme='dark', reduced_motion='reduce')
        page.goto(url)
        toggle = page.locator('.theme-toggle')
        menu = page.get_by_role('menu')
        root = page.locator('html')
        expect(root).to_have_attribute('data-theme', 'dark')

        def activate(element):
            if touch:
                element.tap()
            else:
                element.click()

        activate(toggle)
        expect(menu).to_be_visible()
        box = menu.bounding_box()
        assert box['x'] >= 0 and box['x'] + box['width'] <= width
        activate(menu.get_by_role('menuitemradio', name='Light'))
        expect(menu).to_be_hidden()
        page.reload()
        expect(root).to_have_attribute('data-theme', 'light')
        activate(toggle)
        expect(menu.get_by_role('menuitemradio', checked=True)).to_have_text('Light')
        page.keyboard.press('ArrowUp')
        page.keyboard.press('Enter')
        expect(root).to_have_attribute('data-theme', 'dark')
        activate(toggle)
        page.keyboard.press('Escape')
        expect(menu).to_be_hidden()
        expect(toggle).to_be_focused()
        activate(toggle)
        activate(menu.get_by_role('menuitemradio', name='System theme'))
        page.emulate_media(color_scheme='light')
        expect(root).to_have_attribute('data-theme', 'light')

        expect(page.locator('.shots a')).to_have_count(0)
        for button in page.locator('.features button').all():
            activate(button)
            image = page.locator('.shots img:visible')
            expect(image).to_have_count(1)
            assert image.locator('..').get_attribute('id') == button.get_attribute('aria-controls')
            before = page.url
            activate(image)
            assert page.url == before and len(page.context.pages) == 1
            expect(image).to_be_visible()
        print(f'{width}px: theme controls, saved settings and all three screenshots passed')
        page.context.close()
    # Simulate browser platform reports without downloading the installers.
    for platform, os_name, chip, touch_points, label, target in [
        ('Win32', 'Windows', 'x86', 0, 'Download for Windows', '.exe'),
        ('MacIntel', 'macOS', 'arm', 0, 'Download for Mac', 'arm64.dmg'),
        ('MacIntel', 'macOS', 'x86', 0, 'Download for Mac', 'x64.dmg'),
        ('MacIntel', None, None, 0, 'Download for Mac', '#mac'),
        ('Linux x86_64', None, None, 0, 'Download for Linux', '.deb'),
        ('Linux aarch64', 'Linux', 'arm', 0, 'Download for Linux', '#download'),
        ('MacIntel', None, None, 5, 'Download Shy', '#download'),
        ('Linux armv8l', 'Android', 'arm', 5, 'Download Shy', '#download'),
        ('Unknown', None, None, 0, 'Download Shy', '#download'),
    ]:
        page = browser.new_page(reduced_motion='reduce')
        values = json.dumps([platform, os_name, chip, touch_points])
        page.add_init_script(f"""(() => {{
          const [platform, os, architecture, touch] = {values};
          Object.defineProperties(navigator, {{
            platform: {{value: platform}},
            maxTouchPoints: {{value: touch}},
            userAgentData: {{value: os && {{platform: os, getHighEntropyValues: async () => ({{architecture}})}}}}
          }});
        }})()""")
        page.goto(url, wait_until='domcontentloaded')
        button = page.locator('.actions .button')
        expect(button).to_have_text(label)
        expect(button).to_have_attribute('href', re.compile(re.escape(target) + '$'))
        expect(page.locator('.actions .more')).to_have_attribute('href', '#download')
        page.context.close()
    print('Desktop installers and mobile fallback passed')
    browser.close()
