import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
    let date = Date()
    let data: Snapshot?
    let message: String
}
struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(data:nil,message:"Open Maces Widgets to connect") }
    func getSnapshot(in context: Context, completion: @escaping (Entry)->Void) {
        completion(placeholder(in:context))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>)->Void) {
        Task {
            let entry: Entry
            do {
                entry = Entry(data:try await Feed.load(),message:"Open Maces Widgets to connect")
            } catch { entry = Entry(data:nil,message:"Update unavailable") }
            completion(Timeline(entries:[entry],policy:.after(Date().addingTimeInterval(1800))))
        }
    }
}

struct Card: View {
    @Environment(\.widgetFamily) var size
    let entry: Entry
    var dark: Bool { entry.data?.theme == "night" }
    var ink: Color { dark ? .white : Color(red:0.09,green:0.23,blue:0.34) }
    var accent: Color { dark ? Color(red:0.66,green:0.77,blue:0.93) : entry.data?.theme == "pistachio" ? Color(red:0.18,green:0.29,blue:0.12) : Color(red:0.03,green:0.45,blue:0.42) }
    var paper: Color {
        if dark { return Color(red:0.078,green:0.129,blue:0.227) }
        return entry.data?.theme == "pistachio" ? Color(red:0.945,green:0.957,blue:0.922) : Color(red:0.98,green:0.99,blue:1)
    }
    func market(_ coins: [Snapshot.Coin]?, empty: String) -> some View {
        VStack(spacing:5) {
            if coins?.isEmpty != false { Text(coins == nil ? "Data unavailable" : empty).font(.caption) }
            ForEach(Array((coins ?? []).enumerated()),id:\.offset) { _, x in
                HStack {
                    Text(x.symbol).bold().frame(width:60,alignment:.leading)
                    if let points = x.line, points.count>1, let lo = points.min(), let hi = points.max() {
                        Canvas { context, area in
                            var path = Path()
                            for (i,n) in points.enumerated() {
                                let pt = CGPoint(x:area.width * CGFloat(i) / CGFloat(points.count-1),
                                    y:area.height * CGFloat(hi == lo ? 0.5 : (hi-n)/(hi-lo)))
                                if i == 0 { path.move(to:pt) } else { path.addLine(to:pt) }
                            }
                            context.stroke(path,with:.color(accent),lineWidth:1.6)
                        }.frame(width:48,height:18)
                    }
                    Spacer(minLength:0)
                    Text(x.price)
                    Text(x.change).bold().foregroundStyle(x.change.hasPrefix("+") ? accent : ink)
                        .frame(width:66,alignment:.trailing)
                }.font(.subheadline)
            }
        }
    }
    @ViewBuilder func content(_ d: Snapshot) -> some View {
        if size == .systemMedium {
            market(d.coins,empty:"Star tokens in Explore")
        } else {
            if let p = d.account {
                Text(p.total).font(.title2.bold())
                Text("24h  " + p.change).font(.subheadline.bold())
                Text(p.amount).font(.caption)
            } else { Text(d.balance ? "Unavailable" : "Balance hidden").font(.subheadline) }
            if size == .systemLarge {
                Divider()
                Text("Trending · 24h").font(.caption.bold()).foregroundStyle(accent)
                market(d.trending,empty:"No trends")
                Divider()
                Text("Group calls").font(.caption.bold()).foregroundStyle(accent)
                if !d.group { Text("Hidden").font(.caption) }
                else if let pins = d.pins, !pins.isEmpty {
                    ForEach(pins.indices, id:\.self) { i in
                        HStack {
                            Text(pins[i].symbol).bold()
                            Text(pins[i].action.capitalized)
                            Spacer()
                            Text(Date(timeIntervalSince1970:pins[i].at/1000),style:.relative)
                        }.font(.caption)
                    }
                } else { Text(d.pins == nil ? "Unavailable" : "No active calls").font(.caption) }
            }
        }
    }
    var body: some View {
        VStack(alignment:.leading,spacing:5) {
            Text(size == .systemMedium ? "Maces   /   Watchlist · 24h" : "Maces").bold().foregroundStyle(accent)
            Spacer(minLength:0)
            if let d = entry.data {
                content(d).privacySensitive()
                Spacer(minLength:0)
                let at = Date(timeIntervalSince1970:(size == .systemMedium ? d.at : min(d.at,d.account?.at ?? d.at))/1000)
                HStack {
                    Text(at,style:.relative)
                    Spacer(minLength:0)
                    Text("CoinGecko")
                }.font(.caption2)
            } else { Text(entry.message).font(.caption).lineLimit(3) }
        }.frame(maxWidth:.infinity,alignment:.leading).monospacedDigit().lineLimit(1).minimumScaleFactor(0.65)
            .foregroundStyle(ink).containerBackground(for:.widget) { paper }
            .widgetURL(Feed.root)
    }
}
@main struct MacesHome: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind:"MacesHome",provider:Provider()) { Card(entry:$0) }
            .configurationDisplayName("Maces")
            .description("Portfolio, watchlist and group calls.")
            .supportedFamilies([.systemSmall,.systemMedium,.systemLarge])
    }
}
