"""Browser test for recording, persistence, streaming, personality and deletion.
Use a synthetic mono reference WAV longer than five seconds. Instrumentation
records event timing, never voice bytes, and Chrome's real mic is disabled.
"""
from pathlib import Path
import sys
import time
from playwright.sync_api import sync_playwright, expect


def check(reference, screenshots=False):
    with sync_playwright() as p:
        browser=p.chromium.launch(channel="chrome",headless=True,args=[
            "--mute-audio","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream",
            "--use-file-for-fake-audio-capture="+str(reference.resolve())])
        page=browser.new_page(viewport={"width":1370,"height":950},reduced_motion="reduce")
        page.set_default_timeout(30000)
        expect.set_options(timeout=60000)
        page.on('dialog',lambda dialog:dialog.accept())
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.on('console',lambda msg:print(msg.type,msg.text[:100],flush=True) if msg.type=="error" else None)
        page.goto('http://127.0.0.1:8765/')
        def snap(name):
            if screenshots: page.screenshot(path=name+'.png',full_page=True)
        snap('empty')
        page.click('#capture')
        expect(page.locator('#capture')).to_contain_text('Finish')
        page.wait_for_timeout(5300)
        page.click('#capture')
        expect(page.locator('#words')).not_to_have_value('')
        page.fill('#voiceName','Juniper')
        page.get_by_role("button",name="Warm",exact=True).click()
        page.fill('#behavior','Start every answer with the word Ahoy. Talk like a cheerful sailor.')
        expect(page.locator('#save')).to_be_disabled()
        page.check('#consent')
        snap('form')
        page.click('#save')
        expect(page.locator('#savedStatus')).to_contain_text('Saved in this browser')
        print('Saved recording',flush=True)
        page.reload()
        expect(page.locator('#voices')).to_be_enabled()
        page.select_option('#voices',label='Juniper')
        expect(page.locator('#headline')).to_have_text('Talk to Juniper')
        expect(page.locator('#instructions')).to_contain_text('Ahoy')
        expect(page.locator('#personality')).to_have_text('Warm')
        snap('saved')
        page.fill('#message','Introduce yourself in one short sentence.')
        start=time.perf_counter()
        with page.expect_response('**/api/speak?stream=true',timeout=60000) as stream:
            page.click('#send')
        assert stream.value.status==200
        expect(page.locator('#status')).to_have_text('Speaking')
        print('Typed message to streaming playback %.2fs'%(time.perf_counter()-start),flush=True)
        expect(page.locator('#status')).to_have_text('Ready to talk')
        expect(page.locator('#chatError')).to_be_hidden()
        expect(page.locator('.turn button')).to_have_text('Play reply')
        print('Response',page.locator('.bubble').last.inner_text(),flush=True)
        snap('chat')
        page.click('.turn button')
        expect(page.locator('#status')).to_have_text('Playing audio')
        page.click('#cancel')
        expect(page.locator('#status')).to_have_text('Ready to talk')
        page.click('#edit')
        page.fill('#voiceName','Marin')
        page.click('#save')
        expect(page.locator('#headline')).to_have_text('Talk to Marin')
        page.click('#newVoice')
        page.set_input_files('#file',str(reference))
        expect(page.locator('#words')).not_to_have_value('')
        page.fill('#voiceName','Atlas')
        page.check('#consent')
        page.click('#save')
        expect(page.locator('#headline')).to_have_text('Talk to Atlas')
        page.select_option('#voices',label='Marin')
        expect(page.locator('#headline')).to_have_text('Talk to Marin')
        page.set_viewport_size({'width':390,'height':844})
        snap('phone')
        page.click('#delete')
        expect(page.locator('#profile')).to_be_hidden()
        page.reload()
        expect(page.locator('#voices')).to_be_enabled()
        expect(page.locator('#voices option')).to_have_count(2)
        page.select_option('#voices',label='Atlas')
        expect(page.locator('#headline')).to_have_text('Talk to Atlas')
        page.click('#delete')
        expect(page.locator('#voices')).to_be_disabled()
        assert not errors,errors
        print('Persistence, playback, rename, switch and deletion passed',flush=True)
        browser.close()


if __name__=='__main__':
    check(Path(sys.argv[1]),'--screenshots' in sys.argv)
