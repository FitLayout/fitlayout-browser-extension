/**
 * FitLayout puppetteer backend.
 * (c) 2020-2021 Radek Burget <burgetr@fit.vutbr.cz>
 * 
 * export.js
 * Converts the DOM tree to boxes and creates the output structure.
 */

/**
 * Computes the page size. The body size misses absolutely positioned content (e.g. a page
 * wrapper with position:absolute makes the body 0 px high). The document scroll size covers it
 * but it is never smaller than the viewport, so it is only used as far as the exported boxes
 * reach. Boxes inside fixed-position elements are skipped: they are placed relative to the
 * viewport (e.g. at the bottom of a tall viewport), not to the content.
 */
function getPageSize(boxes) {
	const docWidth = document.documentElement.scrollWidth;
	const docHeight = document.documentElement.scrollHeight;
	let width = document.body.scrollWidth;
	let height = document.body.scrollHeight;
	let fixedPaths = [];
	for (const box of boxes) {
		if (fixedPaths.some(p => box.xpath.startsWith(p)))
			continue;
		if (box.css && box.css.includes('position:fixed')) {
			fixedPaths.push(box.xpath + '/');
			continue;
		}
		width = Math.max(width, Math.min(docWidth, Math.round(box.x + box.width)));
		height = Math.max(height, Math.min(docHeight, Math.round(box.y + box.height)));
	}
	return { width: width, height: height };
}

function fitlayoutExportBoxes() {

	const styleProps = [
		"display",
		"position",
		"color",
		"background-color",
		"border-top",
		"border-right",
		"border-bottom",
		"border-left",
		"overflow",
		"transform",
		"visibility",
		"opacity"
	];

	const fontProps = [
		"font-family",
		"font-size",
		"font-style",
		"font-weight"
	];

	const replacedElements = [
		"img",
		"svg",
		"object",
		"iframe"
	];

	const replacedImages = [
		"img",
		"svg"
	];

	let nextId = 0;

	/**
	 * Creates boxes for a single element.
	 * 
	 * @param {*} e the source element
	 * @param {*} style computed element style
	 */
	function createBoxes(e, style) {
		e.fitlayoutBoxes = []; //the generated boxes (one per line): {id, rect}
		let rects = Array.from(e.getClientRects());
		// find the lines
		let lineStart = 0;
		let lastY = 0;
		let ret = [];
		let i = 0;
		for (i = 0; i < rects.length; i++) {
			const rect = rects[i];
			// detect line breaks
			if (i > lineStart && rect.y != lastY) {
				createLineBox(e, style, rects, lineStart, i, ret);
				// start the next line
				lineStart = i;
			}
			lastY = rect.y;
		}
		//finish the last line
		if (i > lineStart) {
			createLineBox(e, style, rects, lineStart, i, ret);
		}

		return ret;
	}

	/**
	 * Creates a new box for a given sequence of rectangles that form a line
	 * and adds it to a resulting collection.
	 * 
	 * @param {*} e the source element
	 * @param {*} style computed style of the element
	 * @param {*} rects element rectangles
	 * @param {*} lineStart the index of the first rectangle to use
	 * @param {*} lineEnd the index of the first rectangle that is not included
	 * @param {*} ret the results collection to add the box to
	 */
	function createLineBox(e, style, rects, lineStart, lineEnd, ret)
	{
		// compute the bounding box for the line boxes
		const linebox = getSuperRect(rects.slice(lineStart, lineEnd));
		if (rects.length === 1 || (linebox.width > 0 && linebox.height > 0)) { // skip empty boxes in multi-rectangle elements
			// create the box
			const box = createBox(e, style, linebox);
			box.istart = lineStart;
			box.iend = lineEnd;
			ret.push(box);
			// put the reference to the generated box to the source element
			e.fitlayoutBoxes.push({ id: box.id, rect: linebox });
		}
	}

	/**
	 * Creates a single box from a source element.
	 * 
	 * @param {*} e the source element
	 * @param {*} style computed style of the element
	 * @param {*} srect bounding 'super rectangle' of the rectangles that should be considered 
	 */
	function createBox(e, style, srect) {
		let ret = {};
		ret.id = nextId++;
		ret.xpath = e.FLXPath;
		ret.tagName = e.tagName;
		ret.x = srect.x;
		ret.y = srect.y;
		ret.width = srect.width;
		ret.height = srect.height;

		if (isReplacedElement(e)) {
			ret.replaced = true;
		}

		//gather text decoration info for further propagation
		let decoration = {};
		decoration.underline = (style['text-decoration-line'].indexOf('underline') !== -1);
		decoration.lineThrough = (style['text-decoration-line'].indexOf('line-through') !== -1);
		e.fitlayoutDecoration = decoration;

		//mark the boxes that have some background images
		ret.hasBgImage = (style['background-image'] !== 'none');

		if (e.offsetParent === undefined) { //special elements such as <svg>
			ret.parent = getParentId(e.parentElement, srect); //use parent instead of offsetParent
		} else if (e.offsetParent !== null) {
			ret.parent = getParentId(e.offsetParent, srect);
		}
		const domParent = getBoxParentElement(e);
		if (domParent !== null) {
			ret.domParent = getParentId(domParent, srect);
			if (domParent.fitlayoutDecoration !== undefined) {
				//use the propagated text decoration if any
				decoration.underline |= domParent.fitlayoutDecoration.underline;
				decoration.lineThrough |= domParent.fitlayoutDecoration.lineThrough;
			}
		}

		//encode the text decoration
		if (decoration.underline || decoration.lineThrough) {
			ret.decoration = '';
			if (decoration.underline) {
				ret.decoration += 'U';
			}
			if (decoration.lineThrough) {
				ret.decoration += 'T';
			}
		}

		//encode font style properties
		let css = "";
		if (style['font']) { //use the 'font' property if available
			css += 'font:' + style['font'] + ';';
		} else { //use the partial properties when font is not available
			fontProps.forEach((name) => {
				css += name + ':' + style[name] + ';';
			});
		}

		//encode the remaining style properties
		styleProps.forEach((name) => {
			css += name + ":" + style[name] + ";";
		});
		ret.css = css;

		//add attributes
		if (e.hasAttributes()) {
			let attrs = e.attributes;
			ret.attrs = [];
			for (let i = 0; i < attrs.length; i++) {
				ret.attrs.push({
					name: attrs[i].name,
					value: attrs[i].value
				});
			}
		}

		return ret;
	}

	/**
	 * Returns the nearest ancestor element that may own boxes: display:contents ancestors
	 * generate no boxes and are skipped.
	 * 
	 * @param {*} e the source element
	 */
	function getBoxParentElement(e) {
		let p = e.parentElement;
		while (p !== null && p !== document.body
				&& (!p.fitlayoutBoxes || p.fitlayoutBoxes.length === 0)
				&& window.getComputedStyle(p, null).display === 'contents') {
			p = p.parentElement;
		}
		return p;
	}

	/**
	 * Creates a bounding rectangle from a collection of rectangles.
	 * 
	 * @param {*} rects a collection of rectangles
	 */
	function getSuperRect(rects) {
		let x1 = 0;
		let y1 = 0;
		let x2 = 0;
		let y2 = 0;
		let first = true;
		for (rect of rects) {
			if (first || rect.x < x1) {
				x1 = rect.x;
			}
			if (first || rect.y < y1) {
				y1 = rect.y;
			}
			if (first || rect.x + rect.width > x2) {
				x2 = rect.x + rect.width;
			}
			if (first || rect.y + rect.height > y2) {
				y2 = rect.y + rect.height;
			}
			first = false;
		}
		return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
	}

	/**
	 * Finds an ID of a parent box in the parent element. An inline parent split to several
	 * lines generates one box per line; the child box belongs to the line box that overlaps it
	 * vertically the most (or the nearest one when there is no overlap). The child boxes cannot
	 * be matched by their order: several child boxes may share a line of the parent.
	 * 
	 * @param {*} parentElem the parent element
	 * @param {*} rect the bounding rectangle of the child box
	 * @returns a parent box ID
	 */
	function getParentId(parentElem, rect) {
		const boxes = parentElem.fitlayoutBoxes;
		if (!boxes || boxes.length === 0) {
			// this may occur for root element
			return undefined;
		} else if (boxes.length === 1) {
			return boxes[0].id; //block parents and single-line inline parents
		} else {
			let best = boxes[0];
			let bestOverlap = -Infinity;
			for (const box of boxes) {
				// vertical overlap; negative values give the (negated) distance
				const overlap = Math.min(rect.y + rect.height, box.rect.y + box.rect.height)
					- Math.max(rect.y, box.rect.y);
				if (overlap > bestOverlap) {
					best = box;
					bestOverlap = overlap;
				}
			}
			return best.id;
		}
	}

	function addFonts(style, fontSet) {
		let nameStr = style['font-family'];
		nameStr.split(',').forEach((name) => {
			fontSet.add(name.trim().replace(/['"]+/g, ''));
		});
	}

	function getExistingFonts(fontSet) {
		let ret = [];
		fontSet.forEach((name) => {
			if (checkfont(name)) {
				ret.push(name);
			}
		});
		return ret;
	}

	function isVisibleElement(e) {
		if (e.nodeType === Node.ELEMENT_NODE) {

			//special type element such as <svg> -- allow only known replaced elements
			if (e.offsetParent === undefined) {
				return isReplacedElement(e);
			}

			//display:contents elements generate no box (no rects, no offsetParent) but their
			//contents is rendered: process the subtree, the element itself gets no box
			if (window.getComputedStyle(e, null).display === 'contents') {
				return true;
			}

			//elements not shown such as <noscript>
			if (e.offsetParent === null && e.offsetWidth === 0 && e.offsetHeight === 0) {
				return false;
			}

			var cs = window.getComputedStyle(e, null);
			if (cs != null && cs.display === 'none' && cs.visibility === 'visible') {
				return false;
			}
			return true;
		}
		return false;
	}

	function isReplacedElement(e) {
		const tag = e.tagName.toLowerCase();
		if (replacedElements.indexOf(tag) !== -1) {
			return true;
		}
		return false;
	}

	function isImageElement(e) {
		const tag = e.tagName.toLowerCase();
		if (replacedImages.indexOf(tag) !== -1) {
			if (tag == 'img') {
				return e.hasAttribute('src'); //images must have a src specified
			} else {
				return true;
			}
		}
		return false;
	}

	function isTextElem(elem) {
		return (elem.childNodes.length == 1 && elem.firstChild.nodeType == Node.TEXT_NODE); //a single text child
	}

	/**
	 * Processes a DOM subtree recursively, creates the boxes from elements and adds them
	 * to a specified target collection. Updates the collections of fonts and images
	 * found in the subtree.
	 * 
	 * @param {*} root the DOM subtree root 
	 * @param {*} boxList the target list of boxes
	 * @param {*} fontSet a set of known fonts that should be updated
	 * @param {*} imageList a list of images that should be updated
	 */
	function processBoxes(root, boxList, fontSet, imageList) {

		if (isVisibleElement(root)) {
			// get the style
			const style = window.getComputedStyle(root, null);
			addFonts(style, fontSet);
			// generate boxes
			const boxes = createBoxes(root, style);
			if (boxes.length > 0 && isTextElem(root)) {
				boxes[0].text = root.innerText;
			}
			for (box of boxes) {
				// store the box
				boxList.push(box);
				// save image ids
				if (isImageElement(root)) { //img elements
					root.setAttribute('data-fitlayoutid', box.id);
					let img = { id: box.id, bg: false };
					imageList.push(img);
				} else if (box.hasBgImage) { //background images
					root.setAttribute('data-fitlayoutid', box.id);
					//root.setAttribute('data-fitlayoutbg', '1');
					let img = { id: box.id, bg: true };
					imageList.push(img);
				}
			}

			if (!isReplacedElement(root)) //do not process the contents of replaced boxes
			{
				const children = root.childNodes;
				for (let i = 0; i < children.length; i++) {
					processBoxes(children[i], boxList, fontSet, imageList);
				}
			}

			return boxes.length;
		} else {
			return 0; //no boxes created
		}
	}

	let boxes = [];
	let images = [];
	let fonts = new Set();
	processBoxes(document.body, boxes, fonts, images);

	let metadata = extractJsonLd(document);

	const pageSize = getPageSize(boxes);
	let ret = {
		page: {
			width: pageSize.width,
			height: pageSize.height,
			title: document.title,
			url: location.href
		},
		fonts: getExistingFonts(fonts),
		boxes: boxes,
		images: images,
		metadata: metadata
	}

	return ret;
}
