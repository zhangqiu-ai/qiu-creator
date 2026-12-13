import Foundation
import NaturalLanguage

// One folded synthetic string per line. No asset requests or persistent cache.
let language = NLLanguage.simplifiedChinese
let sentence = NLEmbedding.sentenceEmbedding(for: language)
guard let model = sentence ?? NLEmbedding.wordEmbedding(for: language) else {
  FileHandle.standardError.write(Data("No local Chinese NLEmbedding available\n".utf8))
  exit(2)
}
let tokenizer = NLTokenizer(unit: .word)
tokenizer.setLanguage(language)

func encode(_ text: String) -> [Double]? {
  if sentence != nil { return model.vector(for: text) }
  tokenizer.string = text
  var sum = [Double](repeating: 0, count: model.dimension)
  var count = 0
  for range in tokenizer.tokens(for: text.startIndex..<text.endIndex) {
    guard let vector = model.vector(for: String(text[range])) else { continue }
    for i in sum.indices { sum[i] += vector[i] }
    count += 1
  }
  return count == 0 ? nil : sum.map { $0 / Double(count) }
}

func emit<T: Encodable>(_ value: T) throws {
  var data = try JSONEncoder().encode(value)
  data.append(10)
  FileHandle.standardOutput.write(data)
}

try emit([
  "language": language.rawValue, "kind": sentence == nil ? "word" : "sentence",
  "revision": String(model.revision), "dimension": String(model.dimension),
])
while let text = readLine() {
  try autoreleasepool {
    try emit(encode(text))
  }
}
