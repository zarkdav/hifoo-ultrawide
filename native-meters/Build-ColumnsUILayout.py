import argparse
import json
import struct
from pathlib import Path
from uuid import UUID

parser = argparse.ArgumentParser(description='Generate the HiFoo native meters Columns UI preset.')
parser.add_argument('output', type=Path)
args = parser.parse_args()

smp = UUID('32271525-436d-4afa-8dfd-437ab0c83118').bytes_le
splitter = UUID('77653a44-66d1-49e0-9a7a-1c71898c0441').bytes_le
layout = UUID('2cf00365-f2d7-4e78-9fca-c1d56e2707d8').bytes_le
meters = [
    (UUID(f'8c9a922{index}-3c55-4b27-8477-2d4ac023cb10').bytes_le, name)
    for index, name in enumerate((b'HiFoo spectrum',b'HiFoo spectrogram',b'HiFoo peak',b'HiFoo stereo meter'))
]

def ints(*values):
    return struct.pack('<' + 'I'*len(values), *values)

def field(value):
    return ints(len(value)) + value

def panel(id, config, size, locked=False, title=b''):
    return id + struct.pack('<I????I?', 0, locked, False, False, False, size, False) + field(config) + bytes([bool(title)]) + field(title)

settings = {
    'edgeStyle': 0,
    'id': 'settings',
    'isPseudoTransparent': False,
    'panelId': '{1329B617-1D10-4301-920B-337AB2D6148D}',
    'payload': {'locationType': 2, 'path': r'hifoo-ultrawide\hifoo-theme.js'},
    'properties': {'id': 'properties', 'values': {'HiFoo: Use native meters': True}, 'version': '1'},
    'scriptType': 3,
    'version': '1',
}
smp_config = ints(2) + field(json.dumps(settings).encode('utf-8'))

panels = [(smp,smp_config,700)] + [(id,b'',1,True,name) for id,name in meters]
config = ints(0,len(panels)) + b''.join(panel(*item) for item in panels)
config += b''.join(ints(8,item[2],96) for item in panels)
preset = splitter + field(b'HiFoo Ultrawide - Native Meters') + field(config)
requirements = [(splitter,b'Vertical splitter'),(smp,b'Spider Monkey Panel'),*meters]
required = ints(len(requirements)) + b''.join(id+field(name) for id,name in requirements)
dataset = layout + field(b'Layout') + ints(len(requirements),*range(len(requirements))) + field(ints(0,0,1)+preset)
args.output.write_bytes(UUID('9faadff3-e51a-4a8b-b4a3-d209a36ab301').bytes_le+ints(2,1)+required+ints(1)+dataset)
