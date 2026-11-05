r"""Hardware smoke check: python test\smoke.py http://192.168.4.1 (close other viewers)."""
import base64
import getpass
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

base = sys.argv[1].rstrip('/')
username = input('Web UI username [admin]: ') or 'admin'
auth = 'Basic ' + base64.b64encode((username + ':' + getpass.getpass('Web UI password: ')).encode()).decode()


def request(path, data=None, authenticated=True):
    headers = {'Authorization': auth} if authenticated else {}
    body = urllib.parse.urlencode(data).encode() if data is not None else None
    return urllib.request.urlopen(urllib.request.Request(base + path, body, headers), timeout=15)


try:
    request('/api/status', authenticated=False)
    raise AssertionError('Status must require authentication')
except urllib.error.HTTPError as error:
    assert error.code == 401

with request('/api/status') as response:
    status = json.load(response)
assert status['camera_ready'], status
assert status['ap_ip'] and status['ap_ssid']
assert 'ap_password' not in status and 'sta_password' not in status
settings = {'resolution': status['resolution'], 'quality': status['quality'],
            'flash_brightness': status['flash_brightness'], 'flash': int(status['flash'])}
try:
    request('/api/camera', {**settings, 'quality': '99'})
    raise AssertionError('Invalid quality must be rejected')
except urllib.error.HTTPError as error:
    assert error.code == 400

try:
    for resolution in status['resolutions']:
        with request('/api/camera', {**settings, 'resolution': resolution}):
            pass
finally:
    with request('/api/camera', settings):
        pass

stream = urllib.parse.urlsplit(base)._replace(netloc=urllib.parse.urlsplit(base).hostname + ':81', path='/stream').geturl()
with urllib.request.urlopen(stream, timeout=15) as response:
    assert response.headers['Content-Type'].startswith('multipart/x-mixed-replace;')
    started = time.monotonic()
    total = 0
    for index in range(60):
        assert response.readline() == b'--frame\r\n'
        assert response.readline() == b'Content-Type: image/jpeg\r\n'
        length = int(response.readline().split(b':', 1)[1])
        assert response.readline() == b'\r\n'
        frame = response.read(length)
        assert len(frame) == length and frame.startswith(b'\xff\xd8') and frame.endswith(b'\xff\xd9')
        assert response.read(2) == b'\r\n'
        total += length
        if index == 0:
            with request('/api/camera', settings) as applied:
                assert applied.status == 200, 'Settings must remain accessible while streaming'
    elapsed = time.monotonic() - started
    print(f'MJPEG: {60 / elapsed:.1f} fps, {total / 60:.0f} bytes/frame (includes settings request)')
print('PASS: auth, status, validation, resolutions, quality bounds, MJPEG frames, settings during stream')
