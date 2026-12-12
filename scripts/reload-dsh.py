#!/usr/bin/env python3
"""Inspect Linux DSH ACP workers. Only --stop PID may signal a worker."""

import argparse
import os
from pathlib import Path
import signal
import sys


def matches(proc):
    try:
        if proc.stat().st_uid != os.getuid():
            return False
        argv = (proc / 'cmdline').read_bytes().rstrip(b'\0').split(b'\0')
        return (len(argv) == 4 and os.path.basename(argv[0]) == b'node'
                and argv[1:] == [b'/usr/bin/dsh', b'--profile', b'acp']
                and Path(os.readlink(proc / 'exe')).name == 'node')
    except OSError:
        return False


def stop(pid):
    if pid <= 1 or not hasattr(os, 'pidfd_open') or not hasattr(signal, 'pidfd_send_signal'):
        raise ValueError('需要有效的 PID 以及支持 pidfd 的 Linux 和 Python 3.9+')
    # Pin the process before checking argv. A worker that exits cannot be replaced
    # by a new worker with the same numeric PID between validation and SIGTERM.
    fd = os.pidfd_open(pid)
    try:
        if not matches(Path('/proc') / str(pid)):
            raise ValueError('目标不符合当前用户的 DSH ACP 进程条件')
        signal.pidfd_send_signal(fd, signal.SIGTERM)
    finally:
        os.close(fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stop', type=int, metavar='PID', help='向一个已核对的进程发送 SIGTERM')
    args = parser.parse_args()
    if sys.platform != 'linux':
        parser.error('仅支持 Linux')
    if args.stop is None:
        for proc in Path('/proc').glob('[0-9]*'):
            if matches(proc):
                print(proc.name)
        return
    try:
        stop(args.stop)
    except (ValueError, OSError, OverflowError) as exc:
        parser.error(str(exc))
    print(f'已向 PID {args.stop} 发送 SIGTERM')


if __name__ == '__main__':
    main()
