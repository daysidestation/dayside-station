// Run in source-file mode with the audited project's Kotlin compiler and stdlib.
// Kotlin file facades expose top-level properties and functions as JVM methods
// with mangled names. Only trust public declarations recorded in package metadata.
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import org.jetbrains.org.objectweb.asm.*;
import org.jetbrains.org.objectweb.asm.tree.*;
import org.jetbrains.kotlin.metadata.deserialization.Flags;
import org.jetbrains.kotlin.metadata.ProtoBuf.Visibility;
import org.jetbrains.kotlin.metadata.jvm.deserialization.JvmProtoBufUtil;

class KotlinExports {
    public static void main(String[] paths) throws Exception {
        for (int i = 0; i < paths.length; i++) {
            try (JarFile jar = new JarFile(paths[i])) {
                for (JarEntry entry : Collections.list(jar.entries())) {
                    String name = entry.getName();
                    if (!name.startsWith("androidx/") || !name.endsWith("Kt.class")) continue;
                    ClassNode node = new ClassNode();
                    new ClassReader(jar.getInputStream(entry).readAllBytes()).accept(node,
                        ClassReader.SKIP_CODE | ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
                    if (node.visibleAnnotations == null) continue;
                    for (AnnotationNode annotation : node.visibleAnnotations) {
                        if (!annotation.desc.equals("Lkotlin/Metadata;")) continue;
                        Map<String, Object> data = new HashMap<>();
                        for (int n = 0; n < annotation.values.size(); n += 2)
                            data.put((String) annotation.values.get(n), annotation.values.get(n + 1));
                        if (!Integer.valueOf(2).equals(data.get("k")) || data.containsKey("pn")) continue;
                        var decoded = JvmProtoBufUtil.readPackageDataFrom(
                            ((List<?>) data.get("d1")).toArray(String[]::new),
                            ((List<?>) data.get("d2")).toArray(String[]::new));
                        String prefix = i + " " + name.substring(0, name.lastIndexOf('/') + 1).replace('/', '.');
                        for (var f : decoded.getSecond().getFunctionList())
                            if (Flags.VISIBILITY.get(f.getFlags()) == Visibility.PUBLIC)
                                System.out.println(prefix + decoded.getFirst().getString(f.getName()));
                        for (var p : decoded.getSecond().getPropertyList())
                            if (Flags.VISIBILITY.get(p.getFlags()) == Visibility.PUBLIC)
                                System.out.println(prefix + decoded.getFirst().getString(p.getName()));
                    }
                }
            }
        }
    }
}
