import fs from 'node:fs';const data=JSON.parse(fs.readFileSync('dist/catalogue.json','utf8'));fs.writeFileSync('dist/catalogue.js','window.ARCADE_CATALOGUE = '+JSON.stringify(data,null,2)+';\n');
