/**
 * FitLayout puppetteer backend.
 * (c) 2020-2026 Radek Burget <burgetr@fit.vutbr.cz>
 * 
 * lines.js
 * Text line detection in the target DOM.
 */

// Set to true in browser environment where the viewport is limited so that we have to scroll to detect lines.
var fitlayoutScrollEnabled = false;

/**
 * Scans current DOM document and makes the following changes in the body:
 * - All text nodes are wrapped in <XX> elements
 * - Text lines are detected in text nodes and wrapped in separate <XL> elements.  
 */
 function fitlayoutDetectLines() {

	var TEXT_CONT = "XX"; // element name to be used for wrapping the text nodes
	var LINE_CONT = "XL"; // element name to be used for wrapping the detected lines

	function markXPaths(root, rootXPath) {
		root.FLXPath = rootXPath;
		const children = root.childNodes;
		let elemCnt = 0;
		let textCnt = 0;
		for (let i = 0; i < children.length; i++) {
			const child = children[i];
			let xstep = '';
			if (child.nodeType === Node.ELEMENT_NODE) {
				elemCnt++;
				xstep = '*[' + elemCnt + ']';
			} else if (child.nodeType === Node.TEXT_NODE) {
				textCnt++;
				xstep = 'text()[' + textCnt + ']';
			}
			markXPaths(child, rootXPath + '/' + xstep);
		}
	}

	/**
	 * Returns the intersection of the bounding rects of all overflow:hidden/clip
	 * ancestors, or null if no clipping ancestor exists.
	 * All coordinates are viewport-relative (consistent with getClientRects).
	 */
	function getClipRect(element) {
		var clip = null;
		var ancestor = element.parentElement;
		while (ancestor && ancestor !== document.documentElement) {
			var style = window.getComputedStyle(ancestor);
			var clipInX = style.overflowX === 'hidden' || style.overflowX === 'clip';
			var clipInY = style.overflowY === 'hidden' || style.overflowY === 'clip';
			if (clipInX || clipInY) {
				var r = ancestor.getBoundingClientRect();
				if (clip === null) {
					clip = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
				} else {
					if (clipInX) {
						clip.left  = Math.max(clip.left,  r.left);
						clip.right = Math.min(clip.right, r.right);
					}
					if (clipInY) {
						clip.top    = Math.max(clip.top,    r.top);
						clip.bottom = Math.min(clip.bottom, r.bottom);
					}
				}
			}
			ancestor = ancestor.parentElement;
		}
		return clip;
	}

	function isRectVisible(rect, clip) {
		if (clip === null) return true;
		return rect.right  > clip.left  &&
		       rect.left   < clip.right &&
		       rect.bottom > clip.top   &&
		       rect.top    < clip.bottom;
	}

	// a shared range used for measuring character positions
	var measureRange = document.createRange();

	/**
	 * Returns the vertical center of the first non-empty client rectangle
	 * of the character at a given offset in a text node, or null when the
	 * character produces no rectangle (e.g. collapsed whitespace).
	 * Uses Range measurement, so it does not depend on hit-testing: it is not
	 * affected by overlays covering the text (cookie banners, fixed headers,
	 * stretched links), by clipping or by the current scroll position.
	 */
	function getCharCenterY(textNode, offset) {
		measureRange.setStart(textNode, offset);
		measureRange.setEnd(textNode, offset + 1);
		const rects = measureRange.getClientRects();
		for (let i = 0; i < rects.length; i++) {
			if (rects[i].width > 0 || rects[i].height > 0) {
				return rects[i].y + rects[i].height / 2;
			}
		}
		return null;
	}

	/**
	 * Like getCharCenterY but characters without a rectangle take the position
	 * of the next measurable character (so collapsed whitespace goes with the
	 * following text); +Infinity when there is no measurable character left.
	 */
	function getCharLineY(textNode, offset, len) {
		for (let i = offset; i < len; i++) {
			const y = getCharCenterY(textNode, i);
			if (y !== null) {
				return y;
			}
		}
		return Infinity;
	}

	/**
	 * Groups client rectangles to lines (consecutive rectangles with the same y).
	 * @returns a list of {first: index of the first rect, mid: vertical center}
	 */
	function groupLines(rects) {
		let lines = [];
		let lastY = null;
		for (let i = 0; i < rects.length; i++) {
			if (lastY === null || rects[i].y !== lastY) {
				lines.push({ first: i, mid: rects[i].y + rects[i].height / 2 });
				lastY = rects[i].y;
			}
		}
		return lines;
	}

	/**
	 * Computes the text offsets where the individual lines start. For every
	 * line boundary, it performs a binary search for the first character whose
	 * vertical center lies below the midpoint between the two line centers.
	 * @param {Text} textNode the text node
	 * @param {*} lines the lines as returned by groupLines()
	 * @returns the list of start offsets (the first one is always 0)
	 */
	function findLineBreaks(textNode, lines) {
		const len = textNode.length;
		let breaks = [0];
		for (let k = 1; k < lines.length; k++) {
			const threshold = (lines[k - 1].mid + lines[k].mid) / 2;
			let lo = breaks[k - 1];
			let hi = len;
			while (lo < hi) {
				const mid = (lo + hi) >> 1;
				if (getCharLineY(textNode, mid, len) >= threshold) {
					hi = mid;
				} else {
					lo = mid + 1;
				}
			}
			breaks.push(lo);
		}
		return breaks;
	}

	/**
	 * Finds lines in a given XX element and marks them with separate elements.
	 * @param {Element} xx the XX element to be processed.
	 */
	function createLines(xx) {
		const textNode = xx.firstChild;
		const allRects = Array.from(xx.getClientRects());
		if (allRects.length <= 1 || !textNode || textNode.nodeType !== Node.TEXT_NODE) {
			return allRects.length;
		}
		const allLines = groupLines(allRects);
		if (allLines.length <= 1) {
			return allRects.length; // multiple rectangles on a single line: nothing to split
		}
		// lines starting with a rectangle clipped by an overflow:hidden/clip ancestor are dropped
		const clip = getClipRect(xx);
		const firstClippedIdx = allRects.findIndex(r => !isRectVisible(r, clip));
		let lineCnt = allLines.length;
		if (firstClippedIdx !== -1) {
			lineCnt = allLines.findIndex(l => l.first >= firstClippedIdx);
			if (lineCnt === -1) {
				lineCnt = allLines.length; // clipped rect inside the last line: keep it
			}
		}
		if (lineCnt === 0) {
			return 0; // everything clipped
		}
		const breaks = findLineBreaks(textNode, allLines.slice(0, lineCnt + 1));
		// the end of the last kept line: the start of the first clipped line or the end of the text
		if (breaks.length === lineCnt) {
			breaks.push(textNode.length);
		}
		const lines = splitTextByLines(xx, textNode.nodeValue, breaks);
		const parent = xx.parentElement;
		for (const line of lines) {
			parent.insertBefore(line, xx);
		}
		parent.removeChild(xx);
		return lines.length;
	}

	/**
	 * Splits the text into XL elements at the given offsets.
	 *
	 * @param {Element} parent the original text element (for the XPath)
	 * @param {string} text the text content to be split
	 * @param {number[]} breaks line start offsets followed by the end offset
	 */
	function splitTextByLines(parent, text, breaks) {
		var lines = [];
		for (var i = 0; i < breaks.length - 1; i++) {
			if (breaks[i + 1] > breaks[i]) { // skip empty lines
				var line = document.createElement(LINE_CONT);
				line.FLXPath = parent.FLXPath;
				line.appendChild(document.createTextNode(text.substring(breaks[i], breaks[i + 1])));
				lines.push(line);
			}
		}
		return lines;
	}

	function isVisibleElement(e) {
		if (e.nodeType == Node.ELEMENT_NODE) {
			// display:contents elements have no rects of their own but their contents is rendered
			return (e.getClientRects().length > 0 || window.getComputedStyle(e).display === 'contents');
		}
		return false;
	}

	/**
	 * Replaces text nodes with XX elements to avoid mixed content.
	 * @param {Element} p the root element of the subtree to process.
	 */
	function unmix(p) {
		const children = p.childNodes;
		const isMulti = (p.getClientRects().length > 1); //preserve whitespace nodes in multi-rect elements
		// create the elements for thext nodes
		let replace = [];
		for (var i = 0; i < children.length; i++) {
			var child = children.item(i);
			if (child.nodeType == Node.TEXT_NODE && (isMulti || child.nodeValue.trim().length > 0)) {
				var newchild = document.createElement(TEXT_CONT);
				newchild.FLXPath = p.FLXPath + '/node()[' + (i + 1) +']';
				newchild.appendChild(document.createTextNode(child.nodeValue));
				replace.push(newchild);
			} else {
				replace.push(null);
				if (isVisibleElement(child)) {
					unmix(child);
				}
			}
		}
		// replace the text nodes with elements in DOM
		for (var i = 0; i < replace.length; i++) {
			if (replace[i] != null) {
				p.replaceChild(replace[i], children.item(i));
			}
		}
		// remove the text elements that are rendered as empty
		if (isMulti) {
			for (var i = 0; i < replace.length; i++) {
				if (replace[i] != null && replace[i].innerText.length == 0) {
					p.removeChild(replace[i]);
				}
			}
		}
	}

	/**
	 * Makes the inserted XX/XL elements behave like the raw text nodes they replace:
	 * author rules matching any element (e.g. `.grid > *`, `p > * { width: 100% }`)
	 * would otherwise apply to them and change the layout. The :not(#id) parts only
	 * raise the specificity above typical author !important rules.
	 */
	function neutralizeWrappers() {
		const sel = ':not(#fl-n1):not(#fl-n2):not(#fl-n3)';
		const style = document.createElement('style');
		style.textContent = TEXT_CONT + sel + ', ' + LINE_CONT + sel + ' { all: unset !important; }';
		(document.head || document.documentElement).appendChild(style);
	}

	markXPaths(document.body, '//body[1]');
	neutralizeWrappers();
	unmix(document.body);
	var xxs = Array.from(document.getElementsByTagName(TEXT_CONT));

	if (fitlayoutScrollEnabled) {
		// Capture page-absolute Y for every element while scroll is at 0.
		// getBoundingClientRect().top == page-absolute Y when scrollY === 0,
		// which is guaranteed by the caller (contentScript.js scrolls to top first).
		var xxWithY = xxs.map(xx => ({ xx, pageY: xx.getBoundingClientRect().top }));
		xxWithY.sort((a, b) => a.pageY - b.pageY);

		var viewportHeight = window.innerHeight;
		var BAND_BOTTOM_MARGIN = 100; // leave room so elements near the batch tail have their lower rects in view
		var i = 0;
		while (i < xxWithY.length) {
			var bandStart = Math.max(0, xxWithY[i].pageY);
			var bandEnd = bandStart + viewportHeight - BAND_BOTTOM_MARGIN;
			window.scrollTo({ top: bandStart, behavior: 'instant' });
			while (i < xxWithY.length && xxWithY[i].pageY < bandEnd) {
				var n = createLines(xxWithY[i].xx);
				if (n === 0) {
					console.log(xxWithY[i].xx);
				}
				i++;
			}
		}
		window.scrollTo({ top: 0, behavior: 'instant' });
	} else {
		for (var i = 0; i < xxs.length; i++) {
			var n = createLines(xxs[i]);
			if (n === 0) {
				console.log(xxs[i]);
			}
		}
	}
}
