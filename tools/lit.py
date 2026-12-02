import mraa, sys, time
n = int(sys.argv[1]) if len(sys.argv) > 1 else 21
spi = mraa.Spi(0)
spi.frequency(1000000)
spi.mode(mraa.SPI_MODE0)
def frame(cols):
    b = bytearray(4)
    for (r, g, bl) in cols:
        b += bytearray([0xE0 | 3, bl, g, r])      # brightness 3/31: dim
    b += bytearray(4 + len(cols) // 16 + 1)
    return b
cols = [(80, 0, 0)] * n + [(0, 0, 0)] * (150 - n)
spi.write(frame(cols))
print("sent", n, "red")
