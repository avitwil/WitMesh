// setres.exe <target.exe> <resources.dll>
// Gives the target program WitMesh's icon and version details: removes the target's icon, icon-group and version
// resources and copies in the ones from resources.dll (built from app.rc). Runs under Wine during the build.
#include <windows.h>
#include <stdio.h>

typedef struct { LPCWSTR type; LPWSTR name; WORD lang; } Item;
static Item items[512]; static int count;
static const LPCWSTR TYPES[] = { RT_ICON, RT_GROUP_ICON, RT_VERSION };

static LPWSTR keep(LPCWSTR name) { return IS_INTRESOURCE(name) ? (LPWSTR)name : _wcsdup(name); }
static BOOL CALLBACK onLang(HMODULE m, LPCWSTR type, LPCWSTR name, WORD lang, LONG_PTR p) {
  if (count < 512) { items[count].type = type; items[count].name = keep(name); items[count].lang = lang; count++; } return TRUE;
}
static BOOL CALLBACK onName(HMODULE m, LPCWSTR type, LPWSTR name, LONG_PTR p) { EnumResourceLanguagesW(m, type, name, onLang, p); return TRUE; }
static HMODULE list(LPCWSTR file) {
  HMODULE m = LoadLibraryExW(file, NULL, LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE);
  if (!m) return NULL;
  count = 0; for (int i = 0; i < 3; i++) EnumResourceNamesW(m, TYPES[i], onName, 0);
  return m;
}

int wmain(int argc, wchar_t **argv) {
  if (argc != 3) { fprintf(stderr, "usage: setres target.exe resources.dll\n"); return 2; }
  HMODULE old = list(argv[1]); if (!old) { fprintf(stderr, "cannot read the target\n"); return 1; }
  static Item gone[512]; int ngone = count; memcpy(gone, items, sizeof(Item) * count); FreeLibrary(old);
  HMODULE src = list(argv[2]); if (!src || !count) { fprintf(stderr, "cannot read the resources\n"); return 1; }
  HANDLE h = BeginUpdateResourceW(argv[1], FALSE); if (!h) { fprintf(stderr, "cannot open the target for update\n"); return 1; }
  for (int i = 0; i < ngone; i++) if (!UpdateResourceW(h, gone[i].type, gone[i].name, gone[i].lang, NULL, 0)) { fprintf(stderr, "remove failed\n"); return 1; }
  for (int i = 0; i < count; i++) {
    HRSRC r = FindResourceExW(src, items[i].type, items[i].name, items[i].lang); if (!r) { fprintf(stderr, "resource missing\n"); return 1; }
    if (!UpdateResourceW(h, items[i].type, items[i].name, items[i].lang, LockResource(LoadResource(src, r)), SizeofResource(src, r))) { fprintf(stderr, "add failed\n"); return 1; }
  }
  if (!EndUpdateResourceW(h, FALSE)) { fprintf(stderr, "write failed\n"); return 1; }
  printf("replaced %d resources with %d\n", ngone, count); return 0;
}
