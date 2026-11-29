# Release builds are not minified yet. When they are, keep the kotlinx.serialization classes used
# for structured model output and the Firestore payload maps.
-keepattributes *Annotation*, InnerClasses
-keep,includedescriptorclasses class app.lowercase.**$$serializer { *; }
-keepclassmembers class app.lowercase.** { *** Companion; }
