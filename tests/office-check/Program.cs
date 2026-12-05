// Checks Office files against the schemas of Microsoft's Open XML SDK. Exits with 1 when a file has errors.
using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Validation;

var bad = 0;
foreach (var file in Directory.GetFiles(args[0]))
{
    using OpenXmlPackage? doc = Path.GetExtension(file) switch
    {
        ".pptx" => PresentationDocument.Open(file, false),
        ".docx" => WordprocessingDocument.Open(file, false),
        ".xlsx" => SpreadsheetDocument.Open(file, false),
        _ => null,
    };
    if (doc is null) continue;
    var errors = new OpenXmlValidator(FileFormatVersions.Office2019).Validate(doc).ToList();
    Console.WriteLine($"{Path.GetFileName(file)}: {errors.Count} errors");
    foreach (var e in errors.Take(30)) Console.WriteLine($"  {e.Part?.Uri} {e.Path?.XPath}: {e.Description}");
    bad += errors.Count;
}
return bad == 0 ? 0 : 1;
