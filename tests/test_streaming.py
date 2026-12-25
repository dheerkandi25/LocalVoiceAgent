"""Exercise the stream without loading models or opening the microphone."""
import asyncio
import base64
import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient

from audio_io import AudioError, RATE, write_wave
from engine import Engine
import server


class FrameTests(unittest.TestCase):
    def test_quiet_frame_and_tail(self):
        parts = [np.zeros(8000), np.full(8000,0.5), np.full(5,-0.5)]
        engine = Engine()
        with patch.object(engine, "_audio_parts",return_value=(p for p in parts)):
            frames = list(engine.stream_speech(None,"",""))
        self.assertEqual(list(map(len,frames)),[16000,16000,10])
        self.assertEqual(np.frombuffer(frames[-1],"<i2")[0], -16383)

    def test_reject_non_finite_or_empty(self):
        for part in (np.zeros(RATE), np.full(50,np.nan)):
            engine = Engine()
            with patch.object(engine, "_audio_parts",return_value=(p for p in [part])):
                with self.assertRaises(AudioError):
                    list(engine.stream_speech(None,"",""))


class StreamingTests(unittest.TestCase):
    def setUp(self):
        self.client=TestClient(server.app,base_url="http://127.0.0.1:8765",
                               headers={"Origin":"http://127.0.0.1:8765","X-Timbre":"1"})
        self.client.__enter__()
        self.addCleanup(self.client.__exit__,None,None,None)
        clip=write_wave(np.sin(0.05*np.arange(5*RATE)),RATE)
        self.payload=dict(audio=base64.b64encode(clip).decode(),consent=True,
                          transcript="Sample",text="Hello")
        self.url="/api/speak?stream=true"

    def test_frames_in_order_then_complete(self):
        with patch.object(server.engine,"stream_speech",return_value=(p for p in [b"ab",b"cd"])):
            response=self.client.post(self.url,json=self.payload)
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.headers["cache-control"],"no-store")
        self.assertEqual([json.loads(line) for line in response.iter_lines()],
                         [{"pcm":"YWI="},{"pcm":"Y2Q="},{"done":True}])

    def test_unauthorized_sample_does_not_start(self):
        with patch.object(server.engine, "stream_speech") as model:
            result=self.client.post(self.url,json=dict(self.payload,consent=False))
            self.assertEqual(result.status_code,403)
            model.assert_not_called()

    def test_error_after_partial_audio(self):
        def fail(*args):
            yield b"ab"
            raise AudioError("Try again.")
        with patch.object(server.engine,"stream_speech",fail):
            response=self.client.post(self.url,json=self.payload)
        self.assertEqual([json.loads(line) for line in response.iter_lines()],
                         [{"pcm":"YWI="},{"error":"Try again."}])


class CancellationTests(unittest.IsolatedAsyncioTestCase):
    async def test_first_frame_precedes_completion_and_stop_releases_worker(self):
        wait = threading.Event()
        closed = threading.Event()

        def frames(*args):
            try:
                yield b"ab"
                wait.wait(2)
                yield b"cd"
                self.fail("Generator kept going after Stop")
            finally:
                closed.set()

        with ThreadPoolExecutor(1) as pool, patch.object(server.app.state, "pool",pool,create=True), \
             patch.object(server.engine, "stream_speech", frames):
            events = server.speech_stream(None,"","")
            first = await asyncio.wait_for(anext(events),1)
            self.assertEqual(json.loads(first),{"pcm":"YWI="})
            self.assertFalse(closed.is_set())
            await events.aclose()
            wait.set()
            self.assertTrue(await asyncio.to_thread(closed.wait,1))
