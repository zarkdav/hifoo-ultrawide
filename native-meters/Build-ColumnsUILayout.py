import argparse
import json
import struct
from pathlib import Path
from uuid import UUID

parser = argparse.ArgumentParser(description='Generate the HiFoo native meters Columns UI preset.')
parser.add_argument('output', type=Path)
parser.add_argument('--jsplitter', action='store_true', help='Use JSplitter 4.4.8 as the script host')
parser.add_argument('--native-milkdrop', action='store_true', help='Use the MilkDrop 0.10.6 embedding protocol')
parser.add_argument('--fresh-install', action='store_true', help='Hide status controls and replace the toolbar layout with an empty one')
args = parser.parse_args()

script_host = UUID('b42c29e2-486b-46cf-aa2c-f66fb1201bad' if args.jsplitter else
                   '32271525-436d-4afa-8dfd-437ab0c83118').bytes_le
script_host_name = b'JSplitter' if args.jsplitter else b'Spider Monkey Panel'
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

def panel(id, config, size, locked=False, hidden=False, title=b''):
    return id + struct.pack('<I????I?', 0, locked, hidden, False, False, size, False) + field(config) + bytes([bool(title)]) + field(title)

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
if args.native_milkdrop:
    settings['properties']['values']['HiFoo: Use native MilkDrop'] = True
if args.jsplitter:
    settings['scriptType'] = 1
    settings['payload'] = {
        'isModuleScript': False,
        'script': r"include(fb.ProfilePath + 'hifoo-ultrawide\\hifoo-theme.js');",
    }
script_config = ints(2) + field(json.dumps(settings).encode('utf-8'))
if args.jsplitter:
    # JSplitter's exported configuration appends an empty splitter section.
    script_config += ints(3, 0, 0)

# HiFoo positions the meter windows inside the script panel. Their Columns UI
# containers must stay in the layout so the component can be instantiated.
panels = [(script_host,script_config,700)] + [(id,b'',0,True,True,name) for id,name in meters]
config = ints(0,len(panels)) + b''.join(panel(*item) for item in panels)
config += b''.join(ints(8,item[2],96) for item in panels)
preset = splitter + field(b'HiFoo Ultrawide - Native Meters') + field(config)
requirements = [(splitter,b'Vertical splitter'),(script_host,script_host_name),*meters]
required = ints(len(requirements)) + b''.join(id+field(name) for id,name in requirements)
def dataset(guid, label, data, dependencies=()):
    return guid + field(label) + ints(len(dependencies), *dependencies) + field(data)

datasets = [dataset(layout, b'Layout', ints(0, 0, 1) + preset, range(len(requirements)))]
if args.fresh_install:
    # Columns UI stores the status bar as an int32 and the status pane as a bool.
    misc = ints(0, 4, 0) + ints(1, 1) + b'\x00'
    datasets.append(dataset(UUID('78aa8894-4b2c-477d-b233-e7a7a7663d24').bytes_le, b'Misc layout', misc))
    datasets.append(dataset(UUID('2f802663-0bd1-4d3d-ae7e-0663007a9c2b').bytes_le, b'Toolbars', ints(0, 0)))

args.output.write_bytes(UUID('9faadff3-e51a-4a8b-b4a3-d209a36ab301').bytes_le
                        + ints(2, 1) + required + ints(len(datasets)) + b''.join(datasets))
