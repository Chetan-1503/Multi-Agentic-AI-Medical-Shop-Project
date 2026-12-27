const path = require('path');
const { createWorker, PSM } = require('tesseract.js');

// Uses the eng.traineddata file in the project folder.
async function readText(image) {
    const worker = await createWorker('eng', 1, { cachePath: path.join(__dirname, '..') });
    try {
        await worker.setParameters({
            tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
            preserve_interword_spaces: '1',
            user_defined_dpi: '300'
        });
        const { data } = await worker.recognize(image);
        return data.text || '';
    } finally {
        await worker.terminate();
    }
}

module.exports = { readText };
