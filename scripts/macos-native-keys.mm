// QA only. AppKit sendEvent: follows the application's key-window, responder,
// key-equivalent and menu routing. No Accessibility permission or other app is used.
#import <AppKit/AppKit.h>
#include <node_api.h>
#include <string>
#include <vector>
#include <cctype>

static NSArray<NSDictionary<NSString *, NSData *> *> *savedPasteboard = nil;

static napi_value error(napi_env env, const char *message) {
  napi_throw_error(env, nullptr, message);
  return nullptr;
}
static void boolean(napi_env env, napi_value object, const char *name, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  napi_set_named_property(env, object, name, result);
}
static void number(napi_env env, napi_value object, const char *name, double value) {
  napi_value result;
  napi_create_double(env, value, &result);
  napi_set_named_property(env, object, name, result);
}
static void string(napi_env env, napi_value object, const char *name, NSString *value) {
  napi_value result;
  napi_create_string_utf8(env, value.UTF8String ?: "", NAPI_AUTO_LENGTH, &result);
  napi_set_named_property(env, object, name, result);
}

static NSEvent *event(NSEventType type, NSWindow *window, unsigned short code,
                     NSEventModifierFlags flags, NSString *characters) {
  return [NSEvent keyEventWithType:type location:NSZeroPoint modifierFlags:flags
                       timestamp:NSProcessInfo.processInfo.systemUptime
                    windowNumber:window.windowNumber context:nil characters:characters
       charactersIgnoringModifiers:characters isARepeat:NO keyCode:code];
}

static napi_value sendKey(napi_env env, napi_callback_info info) {
  if (!NSThread.isMainThread) return error(env, "Native key test must run on the AppKit main thread");
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc != 2) return error(env, "Expected a test key and modifier mask");
  char buffer[32]; size_t size = 0; uint32_t mask = 0;
  if (napi_get_value_string_utf8(env, args[0], buffer, sizeof(buffer), &size) != napi_ok ||
      !size || size >= sizeof(buffer) || napi_get_value_uint32(env, args[1], &mask) != napi_ok || mask > 15)
    return error(env, "Invalid native test key");
  const std::string key(buffer, size);
  unsigned short code = 0;
  NSString *characters = nil;
  if (key.size() == 1 && key[0] >= 'a' && key[0] <= 'z') {
    static const unsigned short codes[] = {0,11,8,2,14,3,5,4,34,38,40,37,46,45,31,35,12,15,1,17,32,9,13,7,16,6};
    code = codes[key[0]-'a'];
    const char letter = (mask & 2) ? std::toupper(key[0]) : key[0];
    characters = [[NSString alloc] initWithBytes:&letter length:1 encoding:NSUTF8StringEncoding];
  } else if (key == "space") { code = 49; characters = @" "; }
  else if (key == "backspace") { code = 51; characters = @"\177"; }
  else if (key == "f6") { code = 97; characters = [NSString stringWithFormat:@"%C", (unichar)NSF6FunctionKey]; }
  else return error(env, "Unsupported native test key");
  NSWindow *window = NSApp.keyWindow ?: NSApp.mainWindow;
  if (!window) return error(env, "No test key window");
  [window makeKeyWindow];
  if (NSApp.keyWindow != window) return error(env, "Test window could not become key");
  NSEventModifierFlags flags = 0;
  std::vector<std::pair<unsigned short, NSEventModifierFlags>> modifiers;
  if (mask & 1) modifiers.push_back({55, NSEventModifierFlagCommand});
  if (mask & 8) modifiers.push_back({59, NSEventModifierFlagControl});
  if (mask & 4) modifiers.push_back({58, NSEventModifierFlagOption});
  if (mask & 2) modifiers.push_back({56, NSEventModifierFlagShift});
  const NSEventModifierFlags extra = key == "f6" ? NSEventModifierFlagFunction : 0;
  unsigned int count = 0;
  @try {
    for (const auto &modifier : modifiers) {
      flags |= modifier.second;
      [NSApp sendEvent:event(NSEventTypeFlagsChanged, window, modifier.first, flags, @"")];
      count++;
    }
    [NSApp sendEvent:event(NSEventTypeKeyDown, window, code, flags | extra, characters)]; count++;
    [NSApp sendEvent:event(NSEventTypeKeyUp, window, code, flags | extra, characters)]; count++;
  } @catch (NSException *exception) {
    (void)exception;
    return error(env, "AppKit key dispatch failed");
  } @finally {
    for (auto modifier = modifiers.rbegin(); modifier != modifiers.rend(); ++modifier) {
      flags &= ~modifier->second;
      [NSApp sendEvent:event(NSEventTypeFlagsChanged, window, modifier->first, flags, @"")];
      count++;
    }
  }
  napi_value result;
  napi_create_object(env, &result);
  number(env, result, "eventCount", count);
  number(env, result, "windowNumber", window.windowNumber);
  boolean(env, result, "keyWindow", NSApp.keyWindow == window);
  boolean(env, result, "applicationMenu", NSApp.mainMenu != nil);
  string(env, result, "firstResponder", NSStringFromClass(window.firstResponder.class));
  return result;
}

// Keep all formats in native memory, never print clipboard contents. Restore before exit.
static napi_value saveClipboard(napi_env env, napi_callback_info) {
  if (savedPasteboard) return error(env, "Clipboard snapshot already exists");
  NSMutableArray *items = [NSMutableArray array];
  for (NSPasteboardItem *item in NSPasteboard.generalPasteboard.pasteboardItems) {
    NSMutableDictionary *values = [NSMutableDictionary dictionary];
    for (NSPasteboardType type in item.types) {
      NSData *data = [item dataForType:type];
      if (!data) return error(env, "Cannot safely snapshot an existing clipboard format");
      values[type] = [data copy];
    }
    [items addObject:[values copy]];
  }
  savedPasteboard = [items copy];
  napi_value result;
  napi_create_uint32(env, (uint32_t)items.count, &result);
  return result;
}
static napi_value restoreClipboard(napi_env env, napi_callback_info) {
  if (savedPasteboard) {
    NSMutableArray *items = [NSMutableArray array];
    for (NSDictionary *values in savedPasteboard) {
      NSPasteboardItem *item = [[NSPasteboardItem alloc] init];
      for (NSPasteboardType type in values) [item setData:values[type] forType:type];
      [items addObject:item];
    }
    [NSPasteboard.generalPasteboard clearContents];
    if (items.count) [NSPasteboard.generalPasteboard writeObjects:items];
    savedPasteboard = nil;
  }
  napi_value result; napi_get_boolean(env, true, &result); return result;
}
static napi_value init(napi_env env, napi_value exports) {
  const napi_property_descriptor methods[] = {
    {"sendKey", nullptr, sendKey, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"saveClipboard", nullptr, saveClipboard, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"restoreClipboard", nullptr, restoreClipboard, nullptr, nullptr, nullptr, napi_default, nullptr}
  };
  napi_define_properties(env, exports, 3, methods);
  return exports;
}
NAPI_MODULE(macos_native_keys, init)
