// qc-ocr (QC-142): on-device text recognition with macOS Vision.
//
//   qc-ocr <image path>
//
// Prints one JSON object to stdout: {"lines": ["…", …]}, top to bottom.
// Recognizes Simplified Chinese, Traditional Chinese and English. Vision
// runs entirely on this Mac; the program makes no network requests.
// Exit codes: 0 ok, 2 usage, 3 the image could not be read, 4 recognition failed.

import Foundation
import ImageIO
import Vision

func fail(_ message: String, _ code: Int32) -> Never {
  FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
  exit(code)
}

let args = CommandLine.arguments
guard args.count == 2 else { fail("usage: qc-ocr <image>", 2) }

let url = URL(fileURLWithPath: args[1])
guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
  let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
else { fail("cannot read image", 3) }

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
request.usesLanguageCorrection = true

let handler = VNImageRequestHandler(cgImage: image, options: [:])
do {
  try handler.perform([request])
} catch {
  fail("recognition failed: \(error.localizedDescription)", 4)
}

let observations = request.results ?? []
// Vision's coordinates start at the bottom left: sort top to bottom, then left to right.
let sorted = observations.sorted { a, b in
  let ay = a.boundingBox.maxY
  let by = b.boundingBox.maxY
  if abs(ay - by) > 0.01 { return ay > by }
  return a.boundingBox.minX < b.boundingBox.minX
}
let lines = sorted.compactMap { $0.topCandidates(1).first?.string }

let data = try JSONSerialization.data(withJSONObject: ["lines": lines], options: [])
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write("\n".data(using: .utf8)!)
