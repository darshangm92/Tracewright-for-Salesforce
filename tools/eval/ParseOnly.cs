// Decision 93: C# syntax check with the Roslyn of a .NET SDK. csharp.js compiles this file (only this file, never
// generated code) into a temporary folder and runs it. Reads one Base64 source per line on stdin, parses each as text
// and prints one JSON object: the Roslyn version and the diagnostics per source. Same output as ParseOnly.ps1.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.Json;
using Microsoft.CodeAnalysis.CSharp;

static class ParseOnly
{
    static void Main()
    {
        var results = new List<object>();
        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            var tree = CSharpSyntaxTree.ParseText(Encoding.UTF8.GetString(Convert.FromBase64String(line)));
            results.Add(tree.GetDiagnostics().Select(d =>
            {
                var at = d.Location.GetLineSpan().StartLinePosition;
                return new { code = d.Id, severity = d.Severity.ToString().ToLowerInvariant(), line = at.Line + 1, column = at.Character + 1, message = d.GetMessage(CultureInfo.InvariantCulture) };
            }).ToArray());
        }
        var version = typeof(CSharpSyntaxTree).Assembly.GetName().Version.ToString();
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { roslyn = version, results }));
        Console.OpenStandardOutput().Write(bytes, 0, bytes.Length);
    }
}
