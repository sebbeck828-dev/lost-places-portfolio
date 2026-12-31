-- Die Startfotos liegen wie alle anderen im KV-Speicher (Dateien: seed/start).
UPDATE photos SET
  src = replace(src, 'photos/start/', 'media/start-'),
  thumb = replace(thumb, 'photos/start/', 'media/start-');
