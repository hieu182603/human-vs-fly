"""Shrinks textures with Blender (the locked asset tool): blender -b --python this.py -- jobs.json"""

import json
import sys

import bpy

with open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8") as f:
    jobs = json.load(f)

for job in jobs:
    image = bpy.data.images.load(job["input"])
    # Scale in stages: halving averages neighbours, one big step would skip pixels.
    while image.size[0] >= job["size"] * 2:
        image.scale(image.size[0] // 2, image.size[1] // 2)
    if image.size[0] > job["size"]:
        image.scale(job["size"], job["size"] * image.size[1] // image.size[0])
    image.file_format = "WEBP"
    image.save(filepath=job["output"], quality=job["quality"])
