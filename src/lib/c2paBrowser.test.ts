import { describe, expect, it } from "vitest";
import { readIptc } from "./c2paBrowser";

/** A minimal JPEG whose only content is an XMP APP1 segment. */
function jpegWithXmp(attrs: string): File {
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" ${attrs}/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  const payload = new TextEncoder().encode(`http://ns.adobe.com/xap/1.0/\0${xmp}`);
  const len = payload.length + 2;
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...payload, 0xff, 0xd9]);
  return new File([bytes], "ai.jpg", { type: "image/jpeg" });
}

describe("readIptc", () => {
  it("reads Iptc4xmpExt:DigitalSourceType from a JPEG's XMP", async () => {
    const file = jpegWithXmp('Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"');
    expect(await readIptc(file)).toBe("trainedAlgorithmicMedia");
  });

  it("returns null when the XMP has no source type, and for non-images", async () => {
    expect(await readIptc(jpegWithXmp('Iptc4xmpExt:LocationShown=""'))).toBeNull();
    expect(await readIptc(new File([new Uint8Array(8)], "clip.mp4"))).toBeNull();
    expect(await readIptc(new File([new Uint8Array(8)], "broken.jpg"))).toBeNull();
  });
});
