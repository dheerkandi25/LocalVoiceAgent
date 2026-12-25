"""Verify the role editor with an isolated browser and an authorized WAV."""
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright


def check(reference, screenshots=False):
    with sync_playwright() as runner:
        browser = runner.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        page = browser.new_page(viewport={"width": 1400, "height": 950}, reduced_motion="reduce")
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        expect.set_options(timeout=60000)
        page.goto("http://127.0.0.1:8765/")
        roles = page.locator("#roleOptions label")
        expect(roles).to_have_count(7)
        for width in (390, 1024, 1400):
            page.set_viewport_size({"width":width, "height":950})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            if screenshots:
                page.screenshot(path=f"roles-{width}.png",full_page=True)
        for name in ["Girlfriend", "Friend", "Life Coach", "Motivator", "Narrator", "Teacher"]:
            page.get_by_text(name,exact=True).click()
            expect(page.locator("#roleOptions input:checked")).to_have_value(name)
        page.click("#togglePrompt")
        prompt="Call me Captain at the beginning of every answer. Use examples about the ocean."
        page.fill("#characterPrompt",prompt)
        page.click("#donePrompt")
        page.set_input_files("#file",str(reference))
        expect(page.locator("#words")).not_to_have_value("")
        page.fill("#voiceName","Mira")
        expect(page.locator("#behavior")).to_be_visible()
        assert "example" in page.input_value("#behavior")
        page.fill("#traits","Kind, curious")
        roles.filter(has_text="Narrator").click()
        assert "story" in page.input_value("#behavior")
        roles.filter(has_text="Teacher").click()
        expect(page.locator("#traits")).to_have_value("Kind, curious")
        expect(page.locator("#characterPrompt")).to_have_value(prompt)
        page.check("#consent")
        page.click("#save")
        expect(page.locator("#roleBadge")).to_have_text("Teacher")
        page.reload()
        page.select_option("#voices",label="Mira")
        expect(page.locator("#roleBadge")).to_have_text("Teacher")
        expect(page.locator("#savedPrompt")).to_have_text(prompt)
        print("All roles, draft switching and prompt persistence passed", flush=True)
        page.fill("#message","Teach me what a wave is in one short sentence.")
        with page.expect_request("**/api/reply") as req:
            page.click("#send")
        profile=req.value.post_data_json["persona"]
        assert profile["role"]=="Teacher" and profile["prompt"]==prompt
        expect(page.locator(".turn button").first).to_have_text("Play reply")
        print("Teacher response",page.locator(".bubble").last.inner_text(),flush=True)
        page.click("#edit")
        page.fill("#characterPrompt","")
        roles.filter(has_text="Girlfriend").click()
        page.click("#save")
        expect(page.locator("#roleBadge")).to_have_text("Girlfriend")
        expect(page.locator("#promptDetails")).to_be_hidden()
        expect(page.locator("#messages")).to_be_hidden()
        with page.expect_request("**/api/speak?stream=true") as req:
            page.click("#preview")
        assert "Hey, you" in req.value.post_data_json["text"]
        page.click("#cancel")
        page.click("#newVoice")
        expect(page.locator("#characterPrompt")).to_have_value("")
        expect(page.locator("#roleOptions input:checked")).to_have_value("Custom")
        # Simulate an older record without the new fields in this temporary browser.
        page.evaluate("""async () => {
          const store=await import('/profiles.js');
          const [item]=await store.listProfiles();
          const saved=await store.readProfile(item.id);
          delete saved.role;
          delete saved.prompt;
          await store.saveProfile(saved);
        }""")
        page.reload()
        page.select_option("#voices",label="Mira")
        expect(page.locator("#roleBadge")).to_have_text("Custom")
        expect(page.locator("#personality")).to_contain_text("Affectionate")
        expect(page.locator("#promptDetails")).to_be_hidden()
        print("Role changes, clearing, preview and legacy reload passed",flush=True)
        assert not errors, errors
        browser.close()


if __name__=="__main__":
    check(Path(sys.argv[1]),"--screenshots" in sys.argv)
