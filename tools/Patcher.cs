// OpenCode Customizer — нативный патчер app.asar (C# 5 / .NET Framework, компилируется через Add-Type).
// Не требует Node.js. Используется из oc-manage.ps1.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;

public static class OcCustomizerPatcher
{
    private const string LoaderMark = "oc-customizer-loader";
    private const string Loader =
        "<script id=\"oc-customizer-loader\">(function(){try{if(window.__ocCustomizerBooted)return;window.__ocCustomizerBooted=true;" +
        "var s=document.createElement(\"script\");s.id=\"oc-customizer-engine\";" +
        "s.src=\"oc://renderer/__custom/engine.js?t=\"+Date.now();document.head.appendChild(s)" +
        "}catch(e){console.error(\"[oc-customizer]\",e)}})();</script>";

    private const string MainMark = "/__custom/";
    private const string Anchor = "let r=E.resolve(t,`.${decodeURIComponent(n.pathname)}`),i=E.relative(t,r);";
    private const string Replacement =
        "let _ocp=decodeURIComponent(n.pathname),_oct=t;" +
        "if(_ocp.indexOf(\"/__custom/\")===0){" +
          "if(e.method===\"POST\"&&_ocp.indexOf(\"/__custom/__write/\")===0){" +
            "let _q=_ocp.slice(18);if(!_q||_q.indexOf(\"..\")>=0)return new Response(\"bad\",{status:400});" +
            "try{let _f=E.join(T(),\".config\",\"opencode\",\"desktop-custom\",_q);y(E.dirname(_f),{recursive:!0});w(_f,Buffer.from(await e.arrayBuffer()));" +
            "return new Response(\"ok\",{headers:{\"content-type\":\"text/plain\",\"cache-control\":\"no-store\"}})}" +
            "catch(_e){return new Response(String(_e),{status:500})}" +
          "}" +
          "_oct=E.join(T(),\".config\",\"opencode\",\"desktop-custom\");_ocp=_ocp.slice(9)" +
        "}" +
        "let r=E.resolve(_oct,`.${_ocp}`),i=E.relative(_oct,r);";

    private class Chunk
    {
        public byte[] NewData;
        public byte[] Orig;
        public int OrigStart;
        public int Length;
    }

    /* ------------------------------------------------------------ public API */

    // Возвращает "patched|<версия>" или "already|<версия>". Бросает исключение при ошибке.
    public static string Apply(string asarPath, string backupPath)
    {
        if (!File.Exists(asarPath)) throw new FileNotFoundException("app.asar не найден: " + asarPath);
        byte[] orig = File.ReadAllBytes(asarPath);
        uint b = ReadU32(orig, 4);
        uint d = ReadU32(orig, 12);
        long oldBase = 8 + (long)b;
        string json = Encoding.UTF8.GetString(orig, 16, (int)d);
        JObj header = (JObj)Json.Parse(json);

        JObj outDir = Child(header, "out");
        JObj mainNode = Child(Child(outDir, "main"), "index.js");
        JObj htmlNode = Child(Child(outDir, "renderer"), "index.html");
        JObj pkgNode = Child(header, "package.json");
        if (mainNode == null || htmlNode == null) throw new NotSupportedException("Неожиданная структура app.asar: не найдены out/main/index.js или out/renderer/index.html.");

        string version = "?";
        if (pkgNode != null)
        {
            try
            {
                JObj pjo = Json.Parse(Encoding.UTF8.GetString(ReadNode(orig, oldBase, pkgNode))) as JObj;
                if (pjo != null)
                {
                    object v = pjo.Get("version");
                    if (v is string) version = (string)v;
                }
            }
            catch { }
        }

        string html = Encoding.UTF8.GetString(ReadNode(orig, oldBase, htmlNode));
        string main = Encoding.UTF8.GetString(ReadNode(orig, oldBase, mainNode));
        bool htmlPatched = html.IndexOf(LoaderMark, StringComparison.Ordinal) >= 0;
        bool mainPatched = main.IndexOf(MainMark, StringComparison.Ordinal) >= 0;

        if (htmlPatched && mainPatched) return "already|" + version;
        if (htmlPatched != mainPatched)
            throw new InvalidOperationException("Патч в app.asar применён наполовину (loader: " + (htmlPatched ? "есть" : "нет") + ", сервер __custom: " + (mainPatched ? "есть" : "нет") + "). Восстанови оригинал (restore) и повтори.");

        if (CountOccurrences(main, Anchor) != 1 || html.LastIndexOf("</body>", StringComparison.Ordinal) < 0)
            throw new NotSupportedException("Эта версия OpenCode Desktop (" + version + ") не поддерживается патчером: не найден ожидаемый код приложения. Патч НЕ применён, приложение не тронуто.");

        int bodyIdx = html.LastIndexOf("</body>", StringComparison.Ordinal);
        string newHtmlStr = html.Substring(0, bodyIdx) + "  " + Loader + "\n  " + html.Substring(bodyIdx);
        string newMainStr = main.Replace(Anchor, Replacement);
        byte[] newHtml = Encoding.UTF8.GetBytes(newHtmlStr);
        byte[] newMain = Encoding.UTF8.GetBytes(newMainStr);

        // Бэкап оригинала (перезаписываем при каждой установке на непатченный asar)
        if (!string.IsNullOrEmpty(backupPath))
        {
            string bdir = Path.GetDirectoryName(backupPath);
            if (!string.IsNullOrEmpty(bdir)) Directory.CreateDirectory(bdir);
            File.Copy(asarPath, backupPath, true);
        }

        Dictionary<JObj, byte[]> modified = new Dictionary<JObj, byte[]>();
        modified[htmlNode] = newHtml;
        modified[mainNode] = newMain;
        List<Chunk> chunks = new List<Chunk>();
        long rel = 0;
        WalkDir(header, orig, oldBase, modified, chunks, ref rel);

        // Сериализуем заголовок
        string newJson = Json.Write(header);
        byte[] jsonBytes = Encoding.UTF8.GetBytes(newJson);
        int pad = (4 - (jsonBytes.Length % 4)) % 4;
        int payloadSize = 4 + jsonBytes.Length + pad;
        byte[] headerPickle = new byte[4 + payloadSize];
        WriteU32(headerPickle, 0, (uint)payloadSize);
        WriteU32(headerPickle, 4, (uint)jsonBytes.Length);
        Buffer.BlockCopy(jsonBytes, 0, headerPickle, 8, jsonBytes.Length);
        byte[] sizePickle = new byte[8];
        WriteU32(sizePickle, 0, 4);
        WriteU32(sizePickle, 4, (uint)headerPickle.Length);

        string tmp = asarPath + ".oc-new";
        try
        {
            using (FileStream fs = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None, 1048576))
            {
                fs.Write(sizePickle, 0, 8);
                fs.Write(headerPickle, 0, headerPickle.Length);
                foreach (Chunk c in chunks)
                {
                    if (c.NewData != null) fs.Write(c.NewData, 0, c.Length);
                    else fs.Write(c.Orig, c.OrigStart, c.Length);
                }
            }
            long expected = 8L + headerPickle.Length + rel;
            if (new FileInfo(tmp).Length != expected) throw new IOException("Размер нового app.asar не совпал с ожидаемым.");
            ReplaceFile(tmp, asarPath);
        }
        catch
        {
            try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
            throw;
        }
        return "patched|" + version;
    }

    // Возвращает "restored|<версия>" или "clean|<версия>".
    public static string Restore(string asarPath, string backupPath)
    {
        if (!File.Exists(asarPath)) throw new FileNotFoundException("app.asar не найден: " + asarPath);
        bool htmlPatched, mainPatched;
        string version;
        LoadFlags(asarPath, out htmlPatched, out mainPatched, out version);
        if (!htmlPatched && !mainPatched) return "clean|" + version;
        if (!File.Exists(backupPath)) throw new FileNotFoundException("Бэкап оригинала не найден: " + backupPath + ". Восстановление невозможно.");
        string tmp = asarPath + ".oc-restore";
        try
        {
            File.Copy(backupPath, tmp, true);
            ReplaceFile(tmp, asarPath);
        }
        catch
        {
            try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
            throw;
        }
        return "restored|" + version;
    }

    public static string Status(string asarPath)
    {
        if (!File.Exists(asarPath)) return "app.asar не найден: " + asarPath;
        bool htmlPatched, mainPatched;
        string version;
        LoadFlags(asarPath, out htmlPatched, out mainPatched, out version);
        bool patched = htmlPatched && mainPatched;
        StringBuilder sb = new StringBuilder();
        sb.AppendLine("OpenCode Desktop: версия " + version);
        sb.AppendLine("app.asar: " + asarPath);
        if (patched) sb.AppendLine("Состояние: ✅ кастомайзер установлен (патч на месте)");
        else
        {
            sb.AppendLine("Состояние: — патч не установлен (оригинальный app.asar)");
            sb.AppendLine("  loader в index.html: " + (htmlPatched ? "есть" : "нет") + ", сервер __custom в main: " + (mainPatched ? "есть" : "нет"));
        }
        return sb.ToString().TrimEnd();
    }

    /* ------------------------------------------------------------ internals */

    private static void LoadFlags(string asarPath, out bool htmlPatched, out bool mainPatched, out string version)
    {
        byte[] orig = File.ReadAllBytes(asarPath);
        uint b = ReadU32(orig, 4);
        uint d = ReadU32(orig, 12);
        long oldBase = 8 + (long)b;
        string json = Encoding.UTF8.GetString(orig, 16, (int)d);
        JObj header = (JObj)Json.Parse(json);
        JObj outDir = Child(header, "out");
        JObj mainNode = Child(Child(outDir, "main"), "index.js");
        JObj htmlNode = Child(Child(outDir, "renderer"), "index.html");
        JObj pkgNode = Child(header, "package.json");
        version = "?";
        if (pkgNode != null)
        {
            try
            {
                JObj pjo = Json.Parse(Encoding.UTF8.GetString(ReadNode(orig, oldBase, pkgNode))) as JObj;
                if (pjo != null)
                {
                    object v = pjo.Get("version");
                    if (v is string) version = (string)v;
                }
            }
            catch { }
        }
        string html = htmlNode != null ? Encoding.UTF8.GetString(ReadNode(orig, oldBase, htmlNode)) : "";
        string main = mainNode != null ? Encoding.UTF8.GetString(ReadNode(orig, oldBase, mainNode)) : "";
        htmlPatched = html.IndexOf(LoaderMark, StringComparison.Ordinal) >= 0;
        mainPatched = main.IndexOf(MainMark, StringComparison.Ordinal) >= 0;
    }

    private static void WalkDir(JObj node, byte[] orig, long oldBase, Dictionary<JObj, byte[]> modified, List<Chunk> chunks, ref long rel)
    {
        JObj files = Files(node);
        if (files == null) return;
        foreach (string name in files.Keys)
        {
            JObj child = files.Get(name) as JObj;
            if (child == null) continue;
            if (child.Has("files")) { WalkDir(child, orig, oldBase, modified, chunks, ref rel); continue; }
            if (child.Has("unpacked")) continue;
            if (child.Has("link")) continue;
            long off = GetLong(child, "offset");
            long oldSize = GetLong(child, "size");
            Chunk c = new Chunk();
            byte[] nb;
            if (modified.TryGetValue(child, out nb))
            {
                c.NewData = nb;
                c.Length = nb.Length;
                child.Set("size", (object)(long)nb.Length);
                child.Set("integrity", (object)BuildIntegrity(nb));
            }
            else
            {
                c.Orig = orig;
                c.OrigStart = (int)(oldBase + off);
                c.Length = (int)oldSize;
            }
            child.Set("offset", (object)rel.ToString(CultureInfo.InvariantCulture));
            chunks.Add(c);
            rel += c.Length;
        }
    }

    private static byte[] ReadNode(byte[] orig, long oldBase, JObj node)
    {
        long off = GetLong(node, "offset");
        long size = GetLong(node, "size");
        byte[] buf = new byte[size];
        Buffer.BlockCopy(orig, (int)(oldBase + off), buf, 0, (int)size);
        return buf;
    }

    private static void ReplaceFile(string tmp, string target)
    {
        try
        {
            File.Replace(tmp, target, null);
            return;
        }
        catch (Exception e)
        {
            if (!(e is IOException) && !(e is PlatformNotSupportedException) && !(e is UnauthorizedAccessException)) throw;
        }
        try
        {
            File.Copy(tmp, target, true);
            File.Delete(tmp);
        }
        catch (Exception e2)
        {
            if (e2 is IOException || e2 is UnauthorizedAccessException)
                throw new IOException("Файл app.asar занят или недоступен для записи. Полностью закрой OpenCode Desktop и повтори попытку. (" + e2.Message + ")");
            throw;
        }
    }

    private static JObj BuildIntegrity(byte[] data)
    {
        int blockSize = 4 * 1024 * 1024;
        List<string> blocks = new List<string>();
        string full;
        using (SHA256 sha = SHA256.Create())
        {
            if (data.Length == 0) blocks.Add(Hex(sha.ComputeHash(data)));
            for (int o = 0; o < data.Length; o += blockSize)
            {
                int len = Math.Min(blockSize, data.Length - o);
                byte[] chunk = new byte[len];
                Buffer.BlockCopy(data, o, chunk, 0, len);
                blocks.Add(Hex(sha.ComputeHash(chunk)));
            }
            full = Hex(sha.ComputeHash(data));
        }
        JObj integ = new JObj();
        integ.Set("algorithm", (object)"SHA256");
        integ.Set("hash", (object)full);
        integ.Set("blockSize", (object)(long)blockSize);
        JArr arr = new JArr();
        foreach (string x in blocks) arr.Add(x);
        integ.Set("blocks", (object)arr);
        return integ;
    }

    private static string Hex(byte[] h)
    {
        StringBuilder sb = new StringBuilder(h.Length * 2);
        for (int i = 0; i < h.Length; i++) sb.Append(h[i].ToString("x2"));
        return sb.ToString();
    }

    private static int CountOccurrences(string s, string sub)
    {
        int count = 0, idx = 0;
        while ((idx = s.IndexOf(sub, idx, StringComparison.Ordinal)) >= 0) { count++; idx += sub.Length; }
        return count;
    }

    private static uint ReadU32(byte[] a, int o)
    {
        return (uint)(a[o] | (a[o + 1] << 8) | (a[o + 2] << 16) | (a[o + 3] << 24));
    }

    private static void WriteU32(byte[] a, int o, uint v)
    {
        a[o] = (byte)(v & 255);
        a[o + 1] = (byte)((v >> 8) & 255);
        a[o + 2] = (byte)((v >> 16) & 255);
        a[o + 3] = (byte)((v >> 24) & 255);
    }

    private static JObj Files(JObj node)
    {
        if (node == null) return null;
        return node.Get("files") as JObj;
    }

    private static JObj Child(JObj dir, string name)
    {
        if (dir == null) return null;
        JObj f = Files(dir);
        if (f == null) return null;
        return f.Get(name) as JObj;
    }

    private static long GetLong(JObj o, string k)
    {
        object v = o.Get(k);
        if (v is long) return (long)v;
        if (v is double) return (long)(double)v;
        if (v is string) return long.Parse((string)v, CultureInfo.InvariantCulture);
        throw new FormatException("Ожидалось число в поле " + k);
    }

    /* ------------------------------------------------------------ JSON */

    public class JObj
    {
        public List<string> Keys = new List<string>();
        public Dictionary<string, object> Vals = new Dictionary<string, object>();
        public object Get(string k) { object v; return Vals.TryGetValue(k, out v) ? v : null; }
        public bool Has(string k) { return Vals.ContainsKey(k); }
        public void Set(string k, object v) { if (!Vals.ContainsKey(k)) Keys.Add(k); Vals[k] = v; }
    }

    public class JArr : List<object> { }

    public static class Json
    {
        public static object Parse(string s)
        {
            Parser p = new Parser(s);
            object v = p.Value();
            p.End();
            return v;
        }

        private class Parser
        {
            private string s;
            private int i;
            public Parser(string str) { s = str; i = 0; }
            private void Ws() { while (i < s.Length) { char c = s[i]; if (c == ' ' || c == '\n' || c == '\r' || c == '\t') i++; else break; } }
            public void End() { Ws(); if (i < s.Length) throw new FormatException("JSON: лишние данные"); }
            public object Value()
            {
                Ws();
                if (i >= s.Length) throw new FormatException("JSON: неожиданный конец");
                char c = s[i];
                if (c == '{') return Obj();
                if (c == '[') return Arr();
                if (c == '"') return Str();
                if (c == 't') { Lit("true"); return true; }
                if (c == 'f') { Lit("false"); return false; }
                if (c == 'n') { Lit("null"); return null; }
                return Num();
            }
            private void Lit(string w)
            {
                if (i + w.Length > s.Length || string.CompareOrdinal(s, i, w, 0, w.Length) != 0) throw new FormatException("JSON: ожидалось " + w);
                i += w.Length;
            }
            private JObj Obj()
            {
                i++;
                JObj o = new JObj();
                Ws();
                if (i < s.Length && s[i] == '}') { i++; return o; }
                while (true)
                {
                    Ws();
                    if (i >= s.Length || s[i] != '"') throw new FormatException("JSON: ожидался ключ");
                    string k = Str();
                    Ws();
                    if (i >= s.Length || s[i] != ':') throw new FormatException("JSON: ожидалось :");
                    i++;
                    object v = Value();
                    o.Set(k, v);
                    Ws();
                    if (i >= s.Length) throw new FormatException("JSON: конец объекта");
                    char c = s[i++];
                    if (c == ',') continue;
                    if (c == '}') break;
                    throw new FormatException("JSON: ожидалось , или }");
                }
                return o;
            }
            private JArr Arr()
            {
                i++;
                JArr a = new JArr();
                Ws();
                if (i < s.Length && s[i] == ']') { i++; return a; }
                while (true)
                {
                    object v = Value();
                    a.Add(v);
                    Ws();
                    if (i >= s.Length) throw new FormatException("JSON: конец массива");
                    char c = s[i++];
                    if (c == ',') continue;
                    if (c == ']') break;
                    throw new FormatException("JSON: ожидалось , или ]");
                }
                return a;
            }
            private string Str()
            {
                i++;
                StringBuilder sb = new StringBuilder();
                while (i < s.Length)
                {
                    char c = s[i++];
                    if (c == '"') return sb.ToString();
                    if (c == '\\')
                    {
                        if (i >= s.Length) throw new FormatException("JSON: escape");
                        char e = s[i++];
                        switch (e)
                        {
                            case '"': sb.Append('"'); break;
                            case '\\': sb.Append('\\'); break;
                            case '/': sb.Append('/'); break;
                            case 'b': sb.Append('\b'); break;
                            case 'f': sb.Append('\f'); break;
                            case 'n': sb.Append('\n'); break;
                            case 'r': sb.Append('\r'); break;
                            case 't': sb.Append('\t'); break;
                            case 'u':
                                if (i + 4 > s.Length) throw new FormatException("JSON: \\u");
                                int code = int.Parse(s.Substring(i, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture);
                                sb.Append((char)code);
                                i += 4;
                                break;
                            default: throw new FormatException("JSON: неизвестный escape");
                        }
                    }
                    else sb.Append(c);
                }
                throw new FormatException("JSON: незакрытая строка");
            }
            private object Num()
            {
                int st = i;
                while (i < s.Length)
                {
                    char c = s[i];
                    if ((c >= '0' && c <= '9') || c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E') i++;
                    else break;
                }
                string t = s.Substring(st, i - st);
                if (t.Length == 0) throw new FormatException("JSON: число");
                if (t.IndexOf('.') >= 0 || t.IndexOf('e') >= 0 || t.IndexOf('E') >= 0) return double.Parse(t, CultureInfo.InvariantCulture);
                long lv;
                if (long.TryParse(t, NumberStyles.Integer, CultureInfo.InvariantCulture, out lv)) return lv;
                return double.Parse(t, CultureInfo.InvariantCulture);
            }
        }

        public static string Write(object v)
        {
            StringBuilder sb = new StringBuilder(1024);
            WriteVal(sb, v);
            return sb.ToString();
        }

        private static void WriteVal(StringBuilder sb, object v)
        {
            if (v == null) { sb.Append("null"); return; }
            if (v is string) { WriteStr(sb, (string)v); return; }
            if (v is bool) { sb.Append(((bool)v) ? "true" : "false"); return; }
            if (v is int) { sb.Append(((int)v).ToString(CultureInfo.InvariantCulture)); return; }
            if (v is long) { sb.Append(((long)v).ToString(CultureInfo.InvariantCulture)); return; }
            if (v is double) { sb.Append(((double)v).ToString("R", CultureInfo.InvariantCulture)); return; }
            JObj o = v as JObj;
            if (o != null)
            {
                sb.Append('{');
                for (int i = 0; i < o.Keys.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    WriteStr(sb, o.Keys[i]);
                    sb.Append(':');
                    WriteVal(sb, o.Vals[o.Keys[i]]);
                }
                sb.Append('}');
                return;
            }
            JArr a = v as JArr;
            if (a != null)
            {
                sb.Append('[');
                for (int i = 0; i < a.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    WriteVal(sb, a[i]);
                }
                sb.Append(']');
                return;
            }
            throw new InvalidOperationException("JSON: неизвестный тип " + v.GetType());
        }

        private static void WriteStr(StringBuilder sb, string s)
        {
            sb.Append('"');
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
        }
    }
}
