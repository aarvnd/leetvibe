// Bridge between LeetVibe and the language model that ships with macOS (Apple Intelligence).
// Everything runs on this Mac. Usage:
//   leetvibe-apple-ai check        prints "available", or the reason it is not, and exits 1
//   leetvibe-apple-ai chat         reads {"messages":[{"role","content"}]} on stdin, streams the answer to stdout
import Foundation
import FoundationModels

struct Message: Decodable {
  let role: String
  let content: String
}

struct Request: Decodable {
  let messages: [Message]
}

func fail(_ text: String, code: Int32) -> Never {
  FileHandle.standardError.write(Data((text + "\n").utf8))
  exit(code)
}

func unavailableReason() -> String? {
  switch SystemLanguageModel.default.availability {
  case .available:
    return nil
  case .unavailable(.deviceNotEligible):
    return "This Mac does not support Apple Intelligence."
  case .unavailable(.appleIntelligenceNotEnabled):
    return "Apple Intelligence is turned off. Turn it on in System Settings."
  case .unavailable(.modelNotReady):
    return "The Apple Intelligence model is still downloading. Try again in a while."
  case .unavailable:
    return "Apple Intelligence is not available on this Mac."
  }
}

let mode = CommandLine.arguments.dropFirst().first ?? ""

if mode == "check" {
  if let reason = unavailableReason() {
    print(reason)
    exit(1)
  }
  print("available")
  exit(0)
}

guard mode == "chat" else {
  fail("usage: leetvibe-apple-ai check | chat", code: 64)
}
if let reason = unavailableReason() {
  fail(reason, code: 1)
}

let input = FileHandle.standardInput.readDataToEndOfFile()
guard let request = try? JSONDecoder().decode(Request.self, from: input), !request.messages.isEmpty else {
  fail("The request could not be read.", code: 64)
}

let instructions = request.messages.filter { $0.role == "system" }.map(\.content).joined(separator: "\n\n")
let turns = request.messages.filter { $0.role != "system" }
// The session takes one prompt, so earlier turns are written out above the newest question.
let prompt: String
if turns.count == 1 {
  prompt = turns[0].content
} else {
  let earlier = turns.dropLast().map { ($0.role == "assistant" ? "Tutor: " : "Student: ") + $0.content }
  prompt = earlier.joined(separator: "\n\n") + "\n\nStudent: " + (turns.last?.content ?? "")
}

do {
  let session = LanguageModelSession(instructions: instructions)
  var written = ""
  for try await snapshot in session.streamResponse(to: prompt, options: GenerationOptions(temperature: 0.3)) {
    let text = snapshot.content
    // Each snapshot holds the whole answer so far; print only what is new.
    if text.hasPrefix(written) {
      let delta = String(text.dropFirst(written.count))
      if !delta.isEmpty {
        FileHandle.standardOutput.write(Data(delta.utf8))
      }
      written = text
    }
  }
} catch {
  let detail = String(describing: error) + " " + error.localizedDescription
  if detail.localizedCaseInsensitiveContains("context") {
    fail("The problem and code are too long for the Apple Intelligence model.", code: 3)
  }
  if detail.localizedCaseInsensitiveContains("guardrail") {
    fail("The Apple Intelligence model declined to answer this.", code: 4)
  }
  fail("The Apple Intelligence model could not answer (\(error.localizedDescription)).", code: 2)
}
