# Variables

[← Guide](README.md)

A variable is a named value that formulas read: `#battery_level`, `@weather_city`. Some come from the phone, some from data sources you declare (weather, steps), and some you make yourself.

## From the phone

These exist in every lock screen; nothing to declare.

### Time and date

| Variable | Value | At 21:05:07, Tue 17 Mar 2026 |
| --- | --- | --- |
| `#hour24` | hour, 0–23 | 21 |
| `#hour12` | hour, 1–12 | 9 |
| `#minute` | 0–59 | 5 |
| `#second` | 0–59 | 7 |
| `#ampm` | 0 = AM, 1 = PM | 1 |
| `#year` | | 2026 |
| `#month` | **0–11** (January = 0) | 2 |
| `#date` | day of month, 1–31 | 17 |
| `#day_of_week` | **1 = Sunday** … 7 = Saturday | 3 |
| `#time` | now, in milliseconds since 1970 (for `formatDate` and timing) | |
| `#time_format` | the phone's setting: 1 = 24-hour, 0 = 12-hour | |
| `@next_alarm_time` | next alarm as text, empty when none (the preview: empty) | |

Note the two traps: `#month` starts at 0 (use `#month+1` for the number people expect) and `#day_of_week` starts at Sunday = 1. For names, `DateTime` with `MMMM` / `EEEE` is easier.

### Battery

| Variable | Value |
| --- | --- |
| `#battery_level` | 0–100 (the preview: 82) |
| `#battery_state` | 0 = normal, 1 = charging, 2 = low, 3 = full (the preview: 0, or 1 with the **Charging** button) |

### Screen

| Variable | Value |
| --- | --- |
| `#screen_width`, `#screen_height` | layout size in px (1080 wide; height follows the phone, e.g. 2400) |
| `#raw_screen_width`, `#raw_screen_height` | the real panel size |
| `#frame_rate` | current drawing rate |

### Notifications and music

| Variable | Value |
| --- | --- |
| `#sms_unread_count` | unread messages (the preview: 0) |
| `#call_missed_count` | missed calls (the preview: 0) |
| `#music_state` | 1 while music plays (the preview: 0) |

### Pieces and touch

Named pieces expose values as `#name.field`, for example `#clock_img.bmp_width` (picture width), `#unlocker.move_x` / `#unlocker.move_y` (how far the unlock swipe has moved), and `#touch_x`, `#touch_y` (last touch). The preview shows the resting state: nothing touched, nothing moved.

## Weather

Weather comes from the Weather app through a **content provider binder**. You declare which columns you want and the names to keep them under:

```xml
<VariableBinders>
    <ContentProviderBinder name="weather" uri="content://weather/actualWeatherData/1"
        columns="city_name,description,temperature,temperature_range,weather_type"
        countName="has_weather">
        <Variable name="weather_city" type="string" column="city_name"/>
        <Variable name="weather_description" type="string" column="description"/>
        <Variable name="weather_temperature" type="string" column="temperature"/>
        <Variable name="weather_temp" type="int" column="temperature"/>
        <Variable name="weather_range" type="string" column="temperature_range"/>
        <Variable name="weather_type" type="int" column="weather_type"/>
    </ContentProviderBinder>
</VariableBinders>
```

- `<VariableBinders>` sits directly inside `<Lockscreen>`.
- **`name="…"` on each `<Variable>` is the name you use in formulas.** `@weather_description` exists because a `<Variable name="weather_description">` says so. Any name works; the Inventory's weather widget uses `mts_weather_desc`, `mts_weather_temp` and so on.
- `type="string"` keeps the text as the app gives it (`18℃`); `type="int"` keeps only the number (`18`).
- `countName="has_weather"` is 1 when there is weather data and 0 before it arrives or without the Weather app. Use it to hide the line until then: `visibility="#has_weather"`.

Then:

| Formula | Shows |
| --- | --- |
| `@weather_description+' '+@weather_temperature` | Clear 18℃ |
| `#weather_temp+'°'` | 18° |
| `@weather_city+' · '+#weather_temp+'°'` | Your city · 18° |
| `strToUpperCase(@weather_city)` | YOUR CITY |

Columns the editor knows and fills with sample values in the preview:

| Column | Sample | Meaning |
| --- | --- | --- |
| `city_name` | Your city | |
| `description` | Clear | condition in words, in the phone's language |
| `temperature` | 18℃ | current temperature with unit |
| `temperature_range` | 12℃~21℃ | today's low~high |
| `weather_type` | 0 | condition as a number, for picking an icon: `srcExp="'weather/'+#weather_type+'.png'"` |
| `somatosensory` | 17℃ | feels like |
| `humidity` | 55 | % |
| `wind` | 3 | wind level |
| `pressure` | 1013 | |
| `aqilevel` | 60 | air quality index |
| `temperature_unit` | 1 | which unit the user picked |
| `tmphighs`, `tmplows` | 21, 22, 19… | daily forecast highs / lows; bind as `int[]` to read each day, for example `#forecast_high[0]` |
| `forecast_type` | 0, 1, 1… | daily forecast conditions as numbers |
| `weathernamesfrom` | Clear, Cloudy… | daily forecast conditions in words |

Those names in the first column are provider **columns**. To use a forecast column in a formula, bind it to a variable name. Array indexes start at 0 in the editor preview, so `[0]` is the first day and `[1]` the next:

```xml
<Variable name="forecast_high" type="int[]" column="tmphighs"/>
<Variable name="forecast_low" type="int[]" column="tmplows"/>
<Variable name="forecast_type" type="int[]" column="forecast_type"/>
<Variable name="forecast_words" type="string[]" column="weathernamesfrom"/>
```

For example, `@forecast_words[0]+' · '+#forecast_high[0]+'℃'` shows `Clear · 21℃` with the sample data. `@` reads a word; `#` reads a number.

### Weather words and condition numbers

`description` is a short condition such as *Clear* or *Rain*. From Xiaomi Weather, it is text in the phone's language, so exact words can differ by language and provider. Read it with `@weather_description`. The forecast word column `weathernamesfrom` works the same way when bound as a string array.

In **Guide → Try it → Live**, the internet fallback uses these English labels for Open-Meteo weather codes:

| Condition words | Open-Meteo codes |
| --- | --- |
| Clear, Mostly clear, Partly cloudy, Cloudy | 0, 1, 2, 3 |
| Fog | 45, 48 |
| Drizzle | 51–57 |
| Rain | 61–67 |
| Snow | 71–77 |
| Showers | 80–82 |
| Snow showers | 85, 86 |
| Thunderstorm | 95 and above |

`weather_type` is the condition as a number, which themes use to pick a picture. Xiaomi themes read these numbers (taken from the layouts of existing themes; not checked against every version of the Weather app):

| Number | Weather |
| --- | --- |
| 0, 1, 2 | clear, cloudy, overcast |
| 3 | fog |
| 4, 5, 6 | rainstorm, strongest first |
| 7, 8 | thunderstorm, shower |
| 9, 10, 11 | heavy, moderate, light rain |
| 12 | sleet |
| 13, 14 | snowstorm, snow shower |
| 15, 16, 17 | heavy, moderate, light snow |
| 18, 19, 20, 21, 23 | sandstorm and dust |
| 22 | hail |
| 24 | haze |

You rarely need 25 pictures. Bring the numbers down to a few first, and give anything unknown a picture too:

```xml
<Var name="weather_pic" expression="ifelse(#weather_type{=3,#weather_type,#weather_type{=11,4,#weather_type{=17,13,#weather_type{=23,18,0)"/>
<Image x="540" y="880" align="center" w="120" h="120" srcExp="'weather/'+int(#weather_pic)+'.png'"/>
```

That needs `0.png` to `3.png`, `4.png` (rain), `13.png` (snow) and `18.png` (dust and hail). Live and the weathers you can pick while [trying a layout out](editor.md#try-it-out) use the same numbers.

### Live weather in the Guide

The **Live** switch is on the Guide's **Try it** page. With a connected phone, Try it uses weather data the phone shares through Xiaomi Weather. If the phone does not share weather, it looks up an approximate city from the computer's IP address and gets weather from Open-Meteo. That lookup needs an internet connection; it is not GPS location. The result is cached for up to 30 minutes, and the refresh button requests it again.

If the online lookup fails, Try it reports the error and uses sample weather. Turn Live off to use the Clear, Rain, Cloudy and Snow controls. These are preview inputs only: a saved lock screen still reads the Weather app through its binder on the phone.

## Steps

With Mi Fitness / Mi Health installed:

```xml
<ContentProviderBinder name="steps" uri="content://com.mi.health.provider.main/activity/steps/brief"
    columns="steps,goal" countName="has_steps">
    <Variable name="steps" type="int" column="steps"/>
    <Variable name="steps_goal" type="int" column="goal"/>
</ContentProviderBinder>
```

| Formula | Shows (6532 of 8000) |
| --- | --- |
| `format="%d / %d steps" paras="#steps,#steps_goal"` | 6532 / 8000 steps |
| `int(#steps*100/#steps_goal)+'% of goal'` | 81% of goal |

The preview fills `steps` and `goal` with 6532 and 8000.

## Your own variables

A `<Var>` keeps the result of a formula under a name, so a long formula is written once and reused, and the code stays readable.

```xml
<Var name="greeting" type="string"
     expression="ifelse(#hour24{12,'Good morning',#hour24{18,'Good afternoon','Good evening')"/>
<Var name="night" expression="#hour24{6||#hour24}=18"/>

<Text textExp="@greeting" .../>
<Image src="moon.png" visibility="#night" .../>
<Image src="sun.png" visibility="!#night" .../>
```

- `type="string"` for text, leave it out for numbers.
- Read text ones with `@`, numbers with `#`.
- Put them near the top of the layout, before the pieces that use them.

### Lists: VarArray

To pick a value from a fixed list by a number, for example your own weekday names:

```xml
<VarArray type="string">
    <Vars>
        <Var name="day_name" index="#day_of_week-1"/>
    </Vars>
    <Items>
        <Item value="Sun"/><Item value="Mon"/><Item value="Tue"/><Item value="Wed"/>
        <Item value="Thu"/><Item value="Fri"/><Item value="Sat"/>
    </Items>
</VarArray>
```

`@day_name` is now `Tue` (index 2). Items can also be formulas: `<Item expression="…"/>`.

### Changing a variable on a tap or when the screen wakes

`<VariableCommand>` sets a variable when something happens. On screen wake:

```xml
<ExternalCommands>
    <Trigger action="resume">
        <VariableCommand name="intro_start" expression="#time"/>
    </Trigger>
</ExternalCommands>
```

On a tap, inside a `<Button>`:

```xml
<Var name="page" expression="0" const="true"/>
<Button x="0" y="1200" w="1080" h="400">
    <Triggers>
        <Trigger action="up">
            <VariableCommand name="page" expression="1-#page"/>
        </Trigger>
    </Triggers>
</Button>
<Group visibility="eq(#page,0)"> … </Group>
<Group visibility="eq(#page,1)"> … </Group>
```

`const="true"` matters here. Without it the phone works the formula out again on every frame, so `page` is back at 0 right after the tap. (Leaving the `<Var>` out works too: a variable nobody declared starts at 0.)

This is how multi-page lock screens work. The editor finds the variable a `<Button>` changes and that switches groups with `visibility="eq(#page,N)"` (or `#page==N`), and shows one **Page** button per value. A page only counts when its groups hold a real screenful (about 8 pieces or more), so small toggles don't become pages.

While you edit, the preview shows the screen as if it woke a while ago: `init` and `resume` commands have run, and weather and steps are filled in. To see taps, swipes, delays and notifications at work, press [**Try it out**](editor.md#try-it-out).

### Several values under one name

```xml
<Var name="box" type="number[]" values="60,36,110,110" const="true"/>
<Image x="#box[0]" y="#box[1]" w="#box[2]" h="#box[3]" src="icon.png"/>
```

`type="string[]"` holds words (`values="'Mon','Tue'"`), `#box.length` is how many there are, and a command changes one of them with `index`: `<VariableCommand name="box" type="number[]" index="0" expression="80"/>`.

## Theme settings (config.xml)

A `config.xml` next to `manifest.xml` declares settings people can change in Theme Manager (switches, numbers, choices, text). Each has an `id` that becomes a variable:

```xml
<Config>
    <Group text="Clock">
        <CheckBox id="show_seconds" text="Show seconds" default="0"/>
        <StringInput id="my_name" text="Your name" default="Alex"/>
    </Group>
</Config>
```

```xml
<DateTime formatExp="ifelse(#show_seconds,'HH:mm:ss','HH:mm')" .../>
<Text textExp="'Hi, '+@my_name" .../>
```

`'Hi, '+@name` shows **Hi, Alex**. The preview uses each setting's `default`; change them under **Try it out → The theme's own settings**.

Next: [Position, size and style →](layout.md)
