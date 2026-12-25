# unsign.py <file.exe>: removes the Authenticode signature block from a PE file. The runtime's signature covers the file
# as its publisher shipped it; once the icon and name are WitMesh's it no longer matches, and a broken signature is
# worse than none.
import struct, sys
p = sys.argv[1]; b = bytearray(open(p, 'rb').read())
pe = struct.unpack_from('<I', b, 0x3c)[0]; assert b[pe:pe + 4] == b'PE\0\0'
opt = pe + 24; magic = struct.unpack_from('<H', b, opt)[0]; dd = opt + (112 if magic == 0x20b else 96) + 4 * 8  # entry 4: security
off, size = struct.unpack_from('<II', b, dd)
if off and size:
    assert off + size >= len(b) - 8, 'the signature is not at the end of the file'
    struct.pack_into('<II', b, dd, 0, 0); del b[off:]
    open(p, 'wb').write(b); print('signature removed (%d bytes)' % size)
else: print('no signature')
