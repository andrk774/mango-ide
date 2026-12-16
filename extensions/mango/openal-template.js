'use strict';
// Optional desktop audio example. The extension never opens the audio device.
module.exports={label:'OpenAL',description:'Python 3 · пространственный звук · OpenAL Soft',files:{
 'README.md':'# OpenAL · пространственный звук\n\nУстановите Python 3 и OpenAL Soft (в Debian пакет libopenal1). В Windows нужен OpenAL32.dll. Команда `python spatial.py --check` создаёт источник без воспроизведения. Команда `python spatial.py` запускает два коротких тихих тона слева и справа. Для проверки без устройства в Linux используйте `ALSOFT_DRIVERS=null python3 spatial.py --check`. Для теста координат выполните `python -m pytest`.\n',
 'pytest.ini':'[pytest]\ntestpaths = tests\n',
 'requirements-dev.txt':'pytest>=8,<10\n',
 'tests/test_audio.py':'from spatial import position\n\n\ndef test_stereo_positions():\n    assert position(-1) == (-1.0, 0.0, -1.0)\n    assert position(1) == (1.0, 0.0, -1.0)\n',
 'spatial.py':`import ctypes as c
import ctypes.util
import math
import sys
import time


def position(side):
    return (float(side), 0.0, -1.0)


def run(check_only):
    name = c.util.find_library("openal") or c.util.find_library("OpenAL32")
    if not name:
        raise SystemExit("Установите OpenAL Soft")
    al = c.CDLL(name)
    ptr = c.c_void_p
    al.alcOpenDevice.restype = ptr
    al.alcCreateContext.restype = ptr
    al.alcCreateContext.argtypes = [ptr, ptr]
    for func in (al.alcMakeContextCurrent, al.alcDestroyContext, al.alcCloseDevice):
        func.argtypes = [ptr]
    al.alcMakeContextCurrent.restype = c.c_ubyte
    al.alSource3f.argtypes = [c.c_uint, c.c_int] + [c.c_float] * 3
    device = al.alcOpenDevice(None)
    if not device:
        raise SystemExit("Нет доступного аудиоустройства")
    ctx = al.alcCreateContext(device, None)
    source, buffer = c.c_uint(), c.c_uint()
    try:
        if not ctx or not al.alcMakeContextCurrent(ctx):
            raise SystemExit("Не удалось создать контекст OpenAL")
        rate = 22050
        samples = (c.c_short * (rate // 4))()
        for i in range(len(samples)):
            envelope = min(1, i / 300, (len(samples) - 1 - i) / 300)
            samples[i] = int(2800 * envelope * math.sin(2 * math.pi * 440 * i / rate))
        al.alGenBuffers(1, c.byref(buffer))
        al.alBufferData(buffer, 0x1101, samples, c.sizeof(samples), rate)  # AL_FORMAT_MONO16
        al.alGenSources(1, c.byref(source))
        al.alSourcei(source, 0x1009, buffer)  # AL_BUFFER
        for side in (-1, 1):
            al.alSource3f(source, 0x1004, *position(side))  # AL_POSITION
            if not check_only:
                al.alSourcePlay(source)
                time.sleep(0.4)
            if al.alGetError():
                raise SystemExit("Ошибка источника OpenAL")
        print("OpenAL OK")
    finally:
        if source.value:
            al.alDeleteSources(1, c.byref(source))
        if buffer.value:
            al.alDeleteBuffers(1, c.byref(buffer))
        if ctx:
            al.alcMakeContextCurrent(None)
            al.alcDestroyContext(ctx)
        al.alcCloseDevice(device)


if __name__ == "__main__":
    run("--check" in sys.argv)
`
}};
