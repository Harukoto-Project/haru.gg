#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use eframe::egui;

struct Overlay;

impl eframe::App for Overlay {
    fn ui(&mut self, ui: &mut egui::Ui, _: &mut eframe::Frame) {
        egui::Frame::new()
            .fill(egui::Color32::from_black_alpha(176))
            .corner_radius(8)
            .inner_margin(12)
            .show(ui, |ui| {
                ui.label(egui::RichText::new("Haru.GG").color(egui::Color32::WHITE));
            });
    }

    fn clear_color(&self, _: &egui::Visuals) -> [f32; 4] {
        [0.0; 4]
    }
}

fn main() -> eframe::Result {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([180.0, 64.0])
            .with_position([24.0, 24.0])
            .with_transparent(true)
            .with_decorations(false)
            .with_resizable(false)
            .with_active(false)
            .with_always_on_top()
            .with_mouse_passthrough(true),
        renderer: eframe::Renderer::Glow,
        ..Default::default()
    };
    eframe::run_native(
        "Haru.GG Overlay",
        options,
        Box::new(|_| Ok(Box::new(Overlay))),
    )
}
