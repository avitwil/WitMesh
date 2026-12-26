// libwitmeshnode.so — the program the WitMesh app starts to run the agent's core: Node itself, which lives in
// libnode.so beside it (nodejs-mobile, the maintained build of Node's current LTS for Android). Android runs programs
// only from an app's library folder, hence the name. Nothing else is in here.
namespace node { int Start(int argc, char* argv[]); }
int main(int argc, char* argv[]) { return node::Start(argc, argv); }
