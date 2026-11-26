r"""On-device smoke check: python test\smoke.py http://CAMERA_IP:81."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import socket
import time
import urllib.error
import urllib.parse
import urllib.request


def check(base):
    def get(path):
        return urllib.request.urlopen(base + path, timeout=15)

    def status():
        with get('/status') as response:
            assert response.headers.get_content_type() == 'text/plain'
            return dict(line.split(': ', 1) for line in response.read().decode().splitlines())

    def expect_error(path, code):
        try:
            with get(path):
                raise AssertionError(f'{path} unexpectedly returned success')
        except urllib.error.HTTPError as error:
            assert error.code == code, (path, error.code)

    def jpeg(body, length):
        assert len(body) == length, f'JPEG truncated: got {len(body)} of {length} bytes'
        assert body[:2] == b'\xff\xd8' and body[-2:] == b'\xff\xd9', 'Invalid JPEG markers'

    def part(response, boundary):
        assert response.readline() == boundary
        assert response.readline() == b'Content-Type: image/jpeg\r\n'
        name, length = response.readline().split(b':', 1)
        assert name == b'Content-Length'
        assert response.readline() == b'\r\n'
        length = int(length)
        jpeg(response.read(length), length)
        assert response.read(2) == b'\r\n'
        return length

    def snapshot():
        with get('/capture') as response:
            assert response.headers.get_content_type() == 'image/jpeg'
            jpeg(response.read(), int(response.headers['Content-Length']))

    assert status()['camera_ready'] == 'yes'
    assert status()['stream_clients'] == '0', 'Close other viewers before running the smoke check'
    expect_error('/', 404)
    expect_error('/api/status', 404)
    snapshot()

    start = time.monotonic()
    with get('/stream') as response:
        assert response.headers.get_content_type() == 'multipart/x-mixed-replace'
        boundary = b'--' + response.headers.get_param('boundary').encode('ascii') + b'\r\n'
        total = part(response, boundary)
        def check_concurrent_requests():
            assert status()['stream_clients'] == '1'
            snapshot()
            expect_error('/stream', 503)

        # Stop reading only in the dedicated stalled-peer test below. A real
        # backend keeps draining the stream while another client takes a snapshot.
        with ThreadPoolExecutor(max_workers=1) as executor:
            concurrent = executor.submit(check_concurrent_requests)
            for _ in range(59):
                total += part(response, boundary)
            concurrent.result()
    elapsed = time.monotonic() - start
    print(f'MJPEG: {60 / elapsed:.1f} fps, {total / 60:.0f} bytes/frame (includes concurrent requests)')

    def await_clients(count):
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            if int(status()['stream_clients']) == count:
                return
            time.sleep(0.25)
        raise AssertionError(f'Expected {count} stream clients, got {status()["stream_clients"]}')

    await_clients(0)
    url = urllib.parse.urlsplit(base)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as stalled:
        stalled.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 2048)
        stalled.settimeout(15)
        stalled.connect((url.hostname, url.port or 80))
        stalled.sendall(b'GET /stream HTTP/1.1\r\nHost: camera\r\nConnection: close\r\n\r\n')
        assert stalled.recv(1) == b'H'
        await_clients(0)  # Peer remains connected but doesn't read; its lease must expire.
    with get('/stream') as response:
        part(response, boundary)
    print('PASS: status, no WebUI, snapshots, multipart, stream admission and stalled-peer recovery')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', help='camera base URL, including the port (default firmware port: 81)')
    args = parser.parse_args()
    check(args.base.rstrip('/'))
