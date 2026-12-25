"""Optional end-to-end check with a synthetic voice and Chrome's fake mic.

Start the server, install Playwright, then supply two short, authorized WAVs.
The second should contain a spoken question. No real microphone is used.
"""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
import wave

from playwright.sync_api import expect, sync_playwright


def test_conversation(reference, question, mic):
    # Chrome loops its fake device. Leave room to detect the end of a turn.
    with wave.open(str(question), "rb") as source, wave.open(str(mic), "wb") as target:
        assert source.getsampwidth() == 2 and source.getnchannels() == 1
        target.setparams(source.getparams())
        target.writeframes(source.readframes(source.getnframes()))
        target.writeframes(bytes(source.getframerate() * 2 * 4))

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True, args=[
            "--mute-audio", "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream", f"--use-file-for-fake-audio-capture={mic}"])
        page = browser.new_page(reduced_motion="reduce")
        errors = []
        page.on("pageerror", lambda problem: errors.append(str(problem)))
        page.set_default_timeout(90000)
        expect.set_options(timeout=90000)
        page.goto("http://127.0.0.1:8765/")
        page.locator("#file").set_input_files(str(reference))
        expect(page.locator("#words")).not_to_have_value("")
        expect(page.locator("#activate")).to_be_disabled()
        page.check("#consent")
        page.click("#activate")
        page.click("#live")
        expect(page.locator(".turn button").first).to_have_text("Play reply")
        expect(page.locator("#status")).to_contain_text("Listening")
        page.click("#live")
        expect(page.locator("#live")).to_have_attribute("aria-pressed", "false")
        expect(page.locator("#messages .bubble")).to_have_count(2)
        print("Hands-free round trip passed", flush=True)

        page.fill("#message", "Repeat my last question briefly.")
        page.click("#send")
        expect(page.locator(".turn button").nth(1)).to_have_text("Play reply")
        expect(page.locator("#status")).to_have_text("Ready to talk")
        expect(page.locator("#chatError")).to_be_hidden()
        page.click("#clear")
        expect(page.locator("#stage")).to_be_visible()
        page.click("#remove")
        expect(page.locator("#message")).to_be_disabled()
        expect(page.locator("#choose")).to_be_visible()
        assert not errors, errors
        browser.close()
        print("Typed follow-up and reset passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("question", type=Path)
    args = parser.parse_args()
    with TemporaryDirectory() as directory:
        test_conversation(args.reference.resolve(), args.question.resolve(), Path(directory)/"mic.wav")
